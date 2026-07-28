import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicationStreak } from '../../../entities/medication/medication-streak.entity';

@Injectable()
export class MedicationStreakService {
  private static readonly MS_PER_DAY = 24 * 60 * 60 * 1000;

  constructor(
    @InjectRepository(MedicationStreak)
    private readonly streakRepo: Repository<MedicationStreak>,
  ) {}

  async recordDose(patientMedicationId: string, takenAt: Date) {
    const currentDay = this.toUtcDateOnly(takenAt);

    let streak = await this.streakRepo.findOne({
      where: { patient_medication_id: patientMedicationId },
    });

    if (!streak) {
      streak = this.streakRepo.create({
        patient_medication_id: patientMedicationId,
        current_streak: 1,
        longest_streak: 1,
        last_taken_date: currentDay,
      });

      return this.streakRepo.save(streak);
    }

    if (streak.last_taken_date) {
      const prevDay = this.toUtcDateOnly(streak.last_taken_date);
      const diffDays = this.dayDiff(prevDay, currentDay);

      if (diffDays < 0) {
        return streak;
      }

      if (diffDays === 1) {
        streak.current_streak += 1;
      } else if (diffDays > 1) {
        streak.current_streak = 1;
      }
    } else {
      streak.current_streak = 1;
    }

    if (streak.current_streak > streak.longest_streak) {
      streak.longest_streak = streak.current_streak;
    }

    streak.last_taken_date = currentDay;

    return this.streakRepo.save(streak);
  }

  async getStreak(patientMedicationId: string) {
    return this.streakRepo.findOne({
      where: { patient_medication_id: patientMedicationId },
    });
  }

  private toUtcDateOnly(value: Date) {
    return new Date(
      Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
    );
  }

  private dayDiff(from: Date, to: Date) {
    return Math.round(
      (to.getTime() - from.getTime()) / MedicationStreakService.MS_PER_DAY,
    );
  }
}
