import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicationAdherence } from 'src/entities/medication/medication-adherence.entity';
import { MedicationPlan } from 'src/entities/medication/medication-plan.entity';
import { AdherenceStatus } from '../enums/adherence-status.enum';

@Injectable()
export class MedicationAdherenceSyncService {
  constructor(
    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,

    @InjectRepository(MedicationPlan)
    private readonly medicationPlanRepo: Repository<MedicationPlan>,
  ) {}

  async syncTakenDose(params: {
    patientMedicationId: string;
    medicationPlanId?: string | null;
    takenAt: Date;
  }) {
    const { patientMedicationId, medicationPlanId, takenAt } = params;

    let plan: MedicationPlan | null = null;

    if (medicationPlanId) {
      plan = await this.medicationPlanRepo.findOne({
        where: {
          plan_id: medicationPlanId,
          patient_medication_id: patientMedicationId,
        },
      });
    }

    /**
     * اگر planId ارسال نشده باشد، نزدیک‌ترین plan را پیدا می‌کنیم.
     * بازه پیشنهادی: ۲ ساعت قبل تا ۲ ساعت بعد از زمان مصرف.
     */
    if (!plan) {
      const from = new Date(takenAt.getTime() - 2 * 60 * 60 * 1000);
      const to = new Date(takenAt.getTime() + 2 * 60 * 60 * 1000);

      plan = await this.medicationPlanRepo
        .createQueryBuilder('plan')
        .where('plan.patient_medication_id = :patientMedicationId', {
          patientMedicationId,
        })
        .andWhere('plan.expected_at BETWEEN :from AND :to', {
          from,
          to,
        })
        .orderBy(
          'ABS(EXTRACT(EPOCH FROM (plan.expected_at - :takenAt)))',
          'ASC',
        )
        .setParameter('takenAt', takenAt)
        .getOne();
    }

    if (!plan) {
      return {
        synced: false,
        reason: 'NO_MATCHING_PLAN_FOUND',
      };
    }

    const status = this.resolveAdherenceStatus(plan.expected_at, takenAt);

    await this.adherenceRepo
      .createQueryBuilder()
      .insert()
      .into(MedicationAdherence)
      .values({
        patient_medication_id: patientMedicationId,
        medication_plan_id: plan.plan_id,
        expected_at: plan.expected_at,
        taken_at: takenAt,
        status,
      })
      .orUpdate(
        ['taken_at', 'status'],
        ['patient_medication_id', 'expected_at'],
      )
      .execute();

    return {
      synced: true,
      medication_plan_id: plan.plan_id,
      expected_at: plan.expected_at,
      taken_at: takenAt,
      status,
    };
  }

  private resolveAdherenceStatus(
    expectedAt: Date,
    takenAt: Date,
  ): AdherenceStatus {
    const diffInMinutes =
      Math.abs(takenAt.getTime() - expectedAt.getTime()) / 1000 / 60;

    /**
     * اگر مصرف تا ۳۰ دقیقه اختلاف داشته باشد، on-time محسوب می‌شود.
     * اگر بیشتر از ۳۰ دقیقه اختلاف داشته باشد، late محسوب می‌شود.
     */
    if (diffInMinutes <= 30) {
      return AdherenceStatus.TAKEN;
    }

    return AdherenceStatus.LATE;
  }
}
