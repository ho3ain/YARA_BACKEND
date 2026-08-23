import { Injectable } from '@nestjs/common';
import { MedicationAdherenceAnalyticsService } from '../../medication-adherence/services/medicationAdherenceAnalytics.service';

@Injectable()
export class MedicationAdherenceRiskService {
  constructor(
    private readonly adherenceAnalytics: MedicationAdherenceAnalyticsService,
  ) {}

  async evaluateRisk(patientMedicationId: string) {
    const to = new Date();
    const from = new Date(to.getTime() - 14 * 24 * 60 * 60 * 1000);
    const summary = await this.adherenceAnalytics.getPeriodSummary(
      patientMedicationId,
      from,
      to,
    );
    let risk: 'LOW' | 'MEDIUM' | 'HIGH' =
      summary.score < 60 ? 'HIGH' : summary.score < 80 ? 'MEDIUM' : 'LOW';
    if (summary.current_streak === 0 && summary.total > 0) risk = 'HIGH';

    return {
      patient_medication_id: patientMedicationId,
      adherence_rate: summary.score / 100,
      total_occurrences: summary.total,
      missed_doses: summary.missed,
      late_doses: summary.late,
      skipped_doses: summary.skipped,
      risk_level: risk,
      current_streak: summary.current_streak,
    };
  }
}
