import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { AdherenceStatus } from '../enums/adherence-status.enum';

export class AdherenceScoreUtil {
  static calculateScore(taken: number, missed: number, late: number): number {
    const total = taken + missed + late;

    if (total === 0) {
      return 100;
    }

    /**
     * Late به اندازه نصف Taken ارزش دارد.
     */
    const weightedTaken = taken + late * 0.5;

    return Math.round((weightedTaken / total) * 100);
  }

  static calculateCurrentStreak(records: MedicationAdherence[]): number {
    let streak = 0;

    const sortedRecords = [...records].sort(
      (a, b) => b.expected_at.getTime() - a.expected_at.getTime(),
    );

    for (const record of sortedRecords) {
      if (
        record.status === AdherenceStatus.TAKEN ||
        record.status === AdherenceStatus.LATE
      ) {
        streak++;
        continue;
      }

      if (record.status === AdherenceStatus.MISSED) {
        break;
      }
    }

    return streak;
  }
}
