import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThanOrEqual, Repository } from 'typeorm';

import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationStreak } from '../../../entities/medication/medication-streak.entity';
import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

@Injectable()
export class MedicationAdherenceRiskService {
  constructor(
    @InjectRepository(MedicationIntakeLog)
    private readonly intakeRepo: Repository<MedicationIntakeLog>,

    @InjectRepository(MedicationStreak)
    private readonly streakRepo: Repository<MedicationStreak>,
  ) {}

  async evaluateRisk(patientMedicationId: string) {
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

    const logs = await this.intakeRepo.find({
      where: {
        patient_medication_id: patientMedicationId,
        expected_at: MoreThanOrEqual(since),
      },
    });

    const total = logs.length;
    const taken = logs.filter(
      (l) => l.status === MedicationIntakeStatus.TAKEN,
    ).length;
    const missed = logs.filter(
      (l) => l.status === MedicationIntakeStatus.MISSED,
    ).length;

    const adherence = total === 0 ? 0 : taken / total;

    const streak = await this.streakRepo.findOne({
      where: { patient_medication_id: patientMedicationId },
    });

    let risk: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW';

    if (adherence < 0.6) risk = 'HIGH';
    else if (adherence < 0.8) risk = 'MEDIUM';

    if (streak && streak.current_streak === 0) {
      risk = 'HIGH';
    }

    return {
      patient_medication_id: patientMedicationId,
      adherence_rate: adherence,
      total_logs: total,
      missed_doses: missed,
      risk_level: risk,
      current_streak: streak?.current_streak ?? 0,
    };
  }
}
