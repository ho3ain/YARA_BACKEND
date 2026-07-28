import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';

import { MedicationPlan } from 'src/entities/medication/medication-plan.entity';
import { MedicationAdherence } from 'src/entities/medication/medication-adherence.entity';
import { AdherenceStatus } from '../enums/adherence-status.enum';

@Injectable()
export class MedicationAdherenceSchedulerService {
  private readonly logger = new Logger(
    MedicationAdherenceSchedulerService.name,
  );

  constructor(
    @InjectRepository(MedicationPlan)
    private readonly medicationPlanRepo: Repository<MedicationPlan>,

    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,

    private readonly eventEmitter: EventEmitter2,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async detectMissedDoses() {
    const now = new Date();

    /**
     * اگر دوزی بین ۶۰ تا ۹۰ دقیقه قبل برنامه‌ریزی شده
     * و هنوز مصرف یا ثبت نشده باشد، missed محسوب می‌شود.
     */
    const missedWindowStart = new Date(now.getTime() - 90 * 60 * 1000);
    const missedWindowEnd = new Date(now.getTime() - 60 * 60 * 1000);

    const candidatePlans = await this.medicationPlanRepo
      .createQueryBuilder('plan')
      .leftJoinAndSelect('plan.patient_medication', 'patientMedication')
      .leftJoin(
        MedicationAdherence,
        'adherence',
        `
          adherence.patient_medication_id = plan.patient_medication_id
          AND adherence.expected_at = plan.expected_at
        `,
      )
      .where('plan.expected_at BETWEEN :start AND :end', {
        start: missedWindowStart,
        end: missedWindowEnd,
      })
      .andWhere('adherence.adherence_id IS NULL')
      .select([
        'plan.plan_id',
        'plan.patient_medication_id',
        'plan.expected_at',
        'patientMedication.patient_medication_id',
        'patientMedication.patient_id',
      ])
      .getMany();

    if (candidatePlans.length === 0) {
      this.logger.log('Missed dose scan completed. No missed doses found.');
      return {
        scanned: true,
        created: 0,
      };
    }

    const insertPayload = candidatePlans.map((plan) => ({
      patient_medication_id: plan.patient_medication_id,
      medication_plan_id: plan.plan_id,
      expected_at: plan.expected_at,
      taken_at: null,
      status: AdherenceStatus.MISSED,
    }));

    /**
     * orIgnore برای جلوگیری از race condition.
     * البته شرط اصلی جلوگیری از duplicate باید Unique Constraint دیتابیس باشد:
     * patient_medication_id + expected_at
     */
    await this.adherenceRepo
      .createQueryBuilder()
      .insert()
      .into(MedicationAdherence)
      .values(insertPayload)
      .orIgnore()
      .execute();

    for (const plan of candidatePlans) {
      this.eventEmitter.emit('medication.missed', {
        patientMedicationId: plan.patient_medication_id,
        medicationPlanId: plan.plan_id,
        patientId: plan.patient_medication?.patient_id ?? null,
        expectedAt: plan.expected_at,
        detectedAt: now,
      });
    }

    this.logger.warn(
      `Missed dose scan completed. Candidate missed doses: ${candidatePlans.length}`,
    );

    return {
      scanned: true,
      created: candidatePlans.length,
    };
  }
}
