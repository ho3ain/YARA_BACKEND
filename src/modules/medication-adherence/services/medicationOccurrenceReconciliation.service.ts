import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Repository } from 'typeorm';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { projectIntakeStatus } from '../contracts/medication-adherence.contract';
import { AdherenceStatus } from '../enums/adherence-status.enum';
import { generateMedicationOccurrences } from '../utils/medicationOccurrence.util';

const MISSED_AFTER_MINUTES = 60;
const finalizedStatuses = new Set<AdherenceStatus>([
  AdherenceStatus.TAKEN,
  AdherenceStatus.LATE,
  AdherenceStatus.MISSED,
  AdherenceStatus.SKIPPED,
]);

function occurrenceKey(patientMedicationId: string, expectedAt: Date) {
  return `${patientMedicationId}:${expectedAt.toISOString()}`;
}

@Injectable()
export class MedicationOccurrenceReconciliationService {
  constructor(
    @InjectRepository(MedicationPlan)
    private readonly planRepo: Repository<MedicationPlan>,
    @InjectRepository(MedicationIntakeLog)
    private readonly intakeRepo: Repository<MedicationIntakeLog>,
    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async reconcileRange(from: Date, to: Date, now = new Date()) {
    const plans = await this.planRepo.find({
      relations: ['patient_medication', 'patient_medication.patient'],
    });
    return this.reconcilePlans(plans, from, to, now);
  }

  /** Rebuild all due occurrences from persistent plans after any downtime. */
  async reconcileAllDue(now = new Date()) {
    const plans = await this.planRepo.find({
      relations: ['patient_medication', 'patient_medication.patient'],
    });
    const activePlans = plans.filter(
      (plan) => plan.patient_medication?.is_active !== false,
    );
    if (!activePlans.length) return { plans: 0, occurrences: 0 };

    const earliestStart = new Date(
      Math.min(
        ...activePlans.map((plan) => new Date(plan.start_date).getTime()),
      ),
    );
    const cutoff = new Date(now.getTime() - MISSED_AFTER_MINUTES * 60_000);
    if (earliestStart > cutoff) {
      return { plans: activePlans.length, occurrences: 0 };
    }
    return this.reconcilePlans(activePlans, earliestStart, cutoff, now);
  }

  private async reconcilePlans(
    plans: MedicationPlan[],
    from: Date,
    to: Date,
    now: Date,
  ) {
    const activePlans = plans.filter(
      (plan) => plan.patient_medication?.is_active !== false,
    );
    const patientMedicationIds = [
      ...new Set(activePlans.map((plan) => plan.patient_medication_id)),
    ];
    if (!patientMedicationIds.length) return { plans: 0, occurrences: 0 };

    const [intakes, existingOccurrences] = await Promise.all([
      this.intakeRepo.find({
        where: {
          patient_medication_id: In(patientMedicationIds),
          expected_at: Between(from, to),
        },
      }),
      this.adherenceRepo.find({
        where: {
          patient_medication_id: In(patientMedicationIds),
          expected_at: Between(from, to),
        },
      }),
    ]);
    const intakeByOccurrence = new Map(
      intakes.map((intake) => [
        occurrenceKey(intake.patient_medication_id, intake.expected_at),
        intake,
      ]),
    );
    const existingByOccurrence = new Map(
      existingOccurrences.map((occurrence) => [
        occurrenceKey(occurrence.patient_medication_id, occurrence.expected_at),
        occurrence,
      ]),
    );
    const missedCutoff = new Date(
      now.getTime() - MISSED_AFTER_MINUTES * 60_000,
    );
    const values: Array<Partial<MedicationAdherence>> = [];
    const newlyMissed: Array<{
      patientMedicationId: string;
      medicationPlanId: string;
      patientId: string | null;
      expectedAt: Date;
    }> = [];

    for (const plan of activePlans) {
      const timezone =
        plan.patient_medication?.patient?.timezone ?? 'Asia/Tehran';
      const expectedTimes = generateMedicationOccurrences(
        plan,
        from,
        to,
        timezone,
      );
      for (const expectedAt of expectedTimes) {
        const key = occurrenceKey(plan.patient_medication_id, expectedAt);
        const intake = intakeByOccurrence.get(key);
        const existing = existingByOccurrence.get(key);
        let status: AdherenceStatus;
        let takenAt: Date | null = null;

        if (intake) {
          status = projectIntakeStatus({
            patientMedicationId: plan.patient_medication_id,
            medicationPlanId: plan.plan_id,
            expectedAt,
            intakeStatus: intake.status,
            takenAt: intake.taken_at,
          });
          takenAt = intake.taken_at;
        } else if (existing && finalizedStatuses.has(existing.status)) {
          // Preserve legacy finalized projections until operational backfill.
          status = existing.status;
          takenAt = existing.taken_at;
        } else {
          status =
            expectedAt <= missedCutoff
              ? AdherenceStatus.MISSED
              : AdherenceStatus.PENDING;
        }

        if (
          status === AdherenceStatus.MISSED &&
          existing?.status !== AdherenceStatus.MISSED
        ) {
          newlyMissed.push({
            patientMedicationId: plan.patient_medication_id,
            medicationPlanId: plan.plan_id,
            patientId: plan.patient_medication?.patient_id ?? null,
            expectedAt,
          });
        }

        values.push({
          patient_medication_id: plan.patient_medication_id,
          medication_plan_id: plan.plan_id,
          expected_at: expectedAt,
          taken_at: takenAt,
          status,
        });
      }
    }

    if (values.length) {
      await this.adherenceRepo
        .createQueryBuilder()
        .insert()
        .into(MedicationAdherence)
        .values(values)
        .orUpdate(
          ['medication_plan_id', 'taken_at', 'status'],
          ['patient_medication_id', 'expected_at'],
        )
        .execute();
    }

    for (const event of newlyMissed) {
      this.eventEmitter.emit('medication.missed', {
        ...event,
        detectedAt: now,
      });
    }

    return { plans: activePlans.length, occurrences: values.length };
  }
}
