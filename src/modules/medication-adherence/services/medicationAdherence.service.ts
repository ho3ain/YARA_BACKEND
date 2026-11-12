import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import {
  classifyTakenAdherence,
  projectIntakeStatus,
} from '../contracts/medication-adherence.contract';

@Injectable()
export class MedicationAdherenceSyncService {
  constructor(
    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,
  ) {}

  /** Rebuild/update projection from the authoritative operational Intake Log. */
  async syncFromIntake(intake: MedicationIntakeLog, manager?: EntityManager) {
    const repo = manager
      ? manager.getRepository(MedicationAdherence)
      : this.adherenceRepo;
    const existing = await repo.findOne({
      where: {
        patient_medication_id: intake.patient_medication_id,
        expected_at: intake.expected_at,
      },
    });
    const medicationPlanId =
      intake.medication_plan_id ?? existing?.medication_plan_id ?? null;
    if (!medicationPlanId) {
      return { synced: false, reason: 'MEDICATION_PLAN_ID_REQUIRED' };
    }

    const status = projectIntakeStatus({
      patientMedicationId: intake.patient_medication_id,
      medicationPlanId,
      expectedAt: intake.expected_at,
      intakeStatus: intake.status,
      takenAt: intake.taken_at,
    });

    await repo
      .createQueryBuilder()
      .insert()
      .into(MedicationAdherence)
      .values({
        patient_medication_id: intake.patient_medication_id,
        medication_plan_id: medicationPlanId,
        expected_at: intake.expected_at,
        taken_at: intake.taken_at,
        status,
      })
      .orUpdate(
        ['medication_plan_id', 'taken_at', 'status'],
        ['patient_medication_id', 'expected_at'],
      )
      .execute();

    return { synced: true, status, medication_plan_id: medicationPlanId };
  }

  /**
   * @deprecated Projection-only compatibility method. New operational flows
   * must persist MedicationIntakeLog and call `syncFromIntake`.
   */
  async syncTakenDose(params: {
    patientMedicationId: string;
    medicationPlanId?: string | null;
    takenAt: Date;
  }) {
    const occurrence = await this.adherenceRepo.findOne({
      where: {
        patient_medication_id: params.patientMedicationId,
        ...(params.medicationPlanId
          ? { medication_plan_id: params.medicationPlanId }
          : {}),
      },
      order: { expected_at: 'DESC' },
    });
    if (!occurrence) {
      return { synced: false, reason: 'NO_MATCHING_OCCURRENCE_FOUND' };
    }

    occurrence.taken_at = params.takenAt;
    occurrence.status = classifyTakenAdherence(
      occurrence.expected_at,
      params.takenAt,
    );
    await this.adherenceRepo.save(occurrence);
    return {
      synced: true,
      medication_plan_id: occurrence.medication_plan_id,
      expected_at: occurrence.expected_at,
      taken_at: occurrence.taken_at,
      status: occurrence.status,
    };
  }
}
