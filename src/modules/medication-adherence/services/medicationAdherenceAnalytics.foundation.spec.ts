import { Repository } from 'typeorm';
import { Medication } from '../../../entities/medication/medication.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { DrugInteractionService } from '../../medication/services/drugInteraction.service';
import { MedicationAdherenceRiskService } from '../../medication/services/medicationAdherenceRisk.service';
import { PatientMedicationService } from '../../medication/services/patientMedication.service';
import { MedicationAdherenceAnalyticsService } from './medicationAdherenceAnalytics.service';
import { MedicationAdherenceQueryService } from './medicationAdherenceQuery.service';

describe('single MedicationAdherence analytics projection', () => {
  it('calculates one deterministic score from canonical projection counts', async () => {
    const query = {
      getRecordsBetweenDates: jest.fn().mockResolvedValue([]),
      getStatusCounts: jest.fn().mockResolvedValue({
        taken: 1,
        late: 1,
        missed: 0,
        skipped: 1,
        pending: 1,
        total: 4,
      }),
    } as unknown as MedicationAdherenceQueryService;
    const analytics = new MedicationAdherenceAnalyticsService(query);

    const result = await analytics.getPeriodSummary(
      'pm1',
      new Date('2026-08-01T00:00:00Z'),
      new Date('2026-08-31T23:59:59Z'),
    );
    expect(result.score).toBe(75);
    expect(result.skipped).toBe(1);
    expect(result.pending).toBe(1);
  });

  it('makes PatientMedication and risk paths delegate to the same analytics source', async () => {
    const canonicalSummary = {
      patient_medication_id: 'pm1',
      from: new Date(),
      to: new Date(),
      taken: 8,
      late: 1,
      missed: 1,
      skipped: 1,
      pending: 0,
      total: 11,
      score: 85,
      current_streak: 3,
      level: 'GOOD',
    };
    const getPeriodSummary = jest.fn().mockResolvedValue(canonicalSummary);
    const analytics = {
      getPeriodSummary,
    } as unknown as MedicationAdherenceAnalyticsService;
    const patientMedicationService = new PatientMedicationService(
      {
        findOne: jest.fn().mockResolvedValue({
          patient_medication_id: 'pm1',
          patient_id: 'p1',
        }),
      } as unknown as Repository<PatientMedication>,
      {} as Repository<Medication>,
      {} as DrugInteractionService,
      analytics,
    );
    const riskService = new MedicationAdherenceRiskService(analytics);

    const [patientView, riskView] = await Promise.all([
      patientMedicationService.getMedicationAdherence('p1', 'pm1', 30),
      riskService.evaluateRisk('pm1'),
    ]);

    expect(patientView.adherence_rate).toBe(85);
    expect(riskView.adherence_rate).toBe(0.85);
    expect(getPeriodSummary).toHaveBeenCalledTimes(2);
  });
});
