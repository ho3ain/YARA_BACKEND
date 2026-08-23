import { Injectable } from '@nestjs/common';

import { MedicationAdherenceQueryService } from './medicationAdherenceQuery.service';
import { AdherenceScoreUtil } from '../utils/adherenceScore.util';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { AdherenceStatus } from '../enums/adherence-status.enum';

@Injectable()
export class MedicationAdherenceAnalyticsService {
  constructor(
    private readonly adherenceQueryService: MedicationAdherenceQueryService,
  ) {}

  async getAdherenceSummary(patientMedicationId: string) {
    const latestRecords = await this.adherenceQueryService.getLatestRecords(
      patientMedicationId,
      100,
    );

    const counts =
      await this.adherenceQueryService.getStatusCounts(patientMedicationId);

    const score = AdherenceScoreUtil.calculateScore(
      counts.taken,
      counts.missed,
      counts.late,
    );

    return {
      patient_medication_id: patientMedicationId,
      total: counts.total,
      taken: counts.taken,
      missed: counts.missed,
      late: counts.late,
      skipped: counts.skipped,
      pending: counts.pending,
      score,
      current_streak: AdherenceScoreUtil.calculateCurrentStreak(latestRecords),
      level: this.determinePatientLevel(score),
    };
  }

  async getPeriodSummary(patientMedicationId: string, from: Date, to: Date) {
    const [records, counts] = await Promise.all([
      this.adherenceQueryService.getRecordsBetweenDates(
        patientMedicationId,
        from,
        to,
      ),
      this.adherenceQueryService.getStatusCounts(patientMedicationId, from, to),
    ]);
    const score = AdherenceScoreUtil.calculateScore(
      counts.taken,
      counts.missed,
      counts.late,
    );
    return {
      patient_medication_id: patientMedicationId,
      from,
      to,
      ...counts,
      score,
      current_streak: AdherenceScoreUtil.calculateCurrentStreak(records),
      level: this.determinePatientLevel(score),
    };
  }

  async getWeeklyReport(patientMedicationId: string) {
    const to = new Date();

    const from = new Date();
    from.setDate(from.getDate() - 7);

    const records = await this.adherenceQueryService.getRecordsBetweenDates(
      patientMedicationId,
      from,
      to,
    );

    const counts = await this.adherenceQueryService.getStatusCounts(
      patientMedicationId,
      from,
      to,
    );

    const score = AdherenceScoreUtil.calculateScore(
      counts.taken,
      counts.missed,
      counts.late,
    );

    return {
      patient_medication_id: patientMedicationId,
      period: {
        type: 'last_7_days',
        from,
        to,
      },
      total: counts.total,
      taken: counts.taken,
      missed: counts.missed,
      late: counts.late,
      skipped: counts.skipped,
      pending: counts.pending,
      score,
      level: this.determinePatientLevel(score),
      daily_breakdown: this.groupByDay(records),
    };
  }

  async getMonthlyReport(patientMedicationId: string) {
    const to = new Date();

    const from = new Date();
    from.setDate(from.getDate() - 30);

    const records = await this.adherenceQueryService.getRecordsBetweenDates(
      patientMedicationId,
      from,
      to,
    );

    const counts = await this.adherenceQueryService.getStatusCounts(
      patientMedicationId,
      from,
      to,
    );

    const score = AdherenceScoreUtil.calculateScore(
      counts.taken,
      counts.missed,
      counts.late,
    );

    return {
      patient_medication_id: patientMedicationId,
      period: {
        type: 'last_30_days',
        from,
        to,
      },
      total: counts.total,
      taken: counts.taken,
      missed: counts.missed,
      late: counts.late,
      skipped: counts.skipped,
      pending: counts.pending,
      score,
      level: this.determinePatientLevel(score),
      daily_breakdown: this.groupByDay(records),
    };
  }

  private determinePatientLevel(score: number) {
    if (score >= 90) {
      return 'EXCELLENT';
    }

    if (score >= 75) {
      return 'GOOD';
    }

    if (score >= 50) {
      return 'NEEDS_ATTENTION';
    }

    return 'HIGH_RISK';
  }

  private groupByDay(records: MedicationAdherence[]) {
    const result: Record<
      string,
      {
        date: string;
        total: number;
        taken: number;
        missed: number;
        late: number;
        skipped: number;
        pending: number;
        score: number;
      }
    > = {};

    for (const record of records) {
      const date = record.expected_at.toISOString().split('T')[0];

      if (!result[date]) {
        result[date] = {
          date,
          total: 0,
          taken: 0,
          missed: 0,
          late: 0,
          skipped: 0,
          pending: 0,
          score: 100,
        };
      }

      result[date].total++;

      if (record.status === AdherenceStatus.TAKEN) {
        result[date].taken++;
      }

      if (record.status === AdherenceStatus.MISSED) {
        result[date].missed++;
      }

      if (record.status === AdherenceStatus.LATE) {
        result[date].late++;
      }
      if (record.status === AdherenceStatus.SKIPPED) {
        result[date].skipped++;
      }
      if (record.status === AdherenceStatus.PENDING) {
        result[date].pending++;
      }

      result[date].score = AdherenceScoreUtil.calculateScore(
        result[date].taken,
        result[date].missed,
        result[date].late,
      );
    }

    return Object.values(result).sort((a, b) => a.date.localeCompare(b.date));
  }
}
