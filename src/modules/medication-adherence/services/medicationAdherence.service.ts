import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { AdherenceStatus } from '../enums/adherence-status.enum';

@Injectable()
export class MedicationAdherenceSyncService {
  constructor(
    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,
  ) {}

  async syncTakenDose(params: {
    patientMedicationId: string;
    medicationPlanId?: string | null;
    takenAt: Date;
  }) {
    const { patientMedicationId, medicationPlanId, takenAt } = params;
    const from = new Date(takenAt.getTime() - 2 * 60 * 60 * 1000);
    const to = new Date(takenAt.getTime() + 2 * 60 * 60 * 1000);
    const query = this.adherenceRepo
      .createQueryBuilder('occurrence')
      .where('occurrence.patient_medication_id = :patientMedicationId', {
        patientMedicationId,
      })
      .andWhere('occurrence.taken_at IS NULL')
      .andWhere('occurrence.expected_at BETWEEN :from AND :to', { from, to })
      .orderBy(
        'ABS(EXTRACT(EPOCH FROM (occurrence.expected_at - :takenAt)))',
        'ASC',
      )
      .setParameter('takenAt', takenAt);

    if (medicationPlanId) {
      query.andWhere('occurrence.medication_plan_id = :medicationPlanId', {
        medicationPlanId,
      });
    }

    const occurrence = await query.getOne();
    if (!occurrence) {
      return { synced: false, reason: 'NO_MATCHING_OCCURRENCE_FOUND' };
    }

    occurrence.taken_at = takenAt;
    occurrence.status = this.resolveAdherenceStatus(
      occurrence.expected_at,
      takenAt,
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

  private resolveAdherenceStatus(
    expectedAt: Date,
    takenAt: Date,
  ): AdherenceStatus {
    const diffInMinutes =
      Math.abs(takenAt.getTime() - expectedAt.getTime()) / 1000 / 60;
    return diffInMinutes <= 30 ? AdherenceStatus.TAKEN : AdherenceStatus.LATE;
  }
}
