import {
  ProgressMedicationAggregationService,
  type MedicationDoseRow,
} from './progress-medication-aggregation.service';
import { AdherenceStatus } from '../../medication-adherence/enums/adherence-status.enum';

function doseRow(
  overrides: Partial<MedicationDoseRow> = {},
): MedicationDoseRow {
  return {
    adherence_id: 'adherence-1',
    patient_medication_id: 'pm-123',
    medication_name: 'متفورمین',
    custom_name: 'متفورمین صبح',
    quantity_per_dose: '1',
    scheduled_times: ['08:00'],
    expected_at: new Date('2026-05-11T04:30:00.000Z'),
    taken_at: null,
    status: AdherenceStatus.TAKEN,
    ...overrides,
  };
}

describe('ProgressMedicationAggregationService.toEvent', () => {
  const service = new ProgressMedicationAggregationService(
    {} as never,
    {} as never,
  );

  it('binds the dose to its patient_medication_id so renamed medications stay identifiable', () => {
    const event = service['toEvent'](doseRow(), 'Asia/Tehran');

    expect(event.patient_medication_id).toBe('pm-123');
    // The UUID must not leak into user-facing fields rendered by the list card.
    expect(event.fields.some((f) => f.value.includes('pm-123'))).toBe(false);
  });

  it('computes the event day key and status in the subject timezone', () => {
    const event = service['toEvent'](
      doseRow({
        expected_at: new Date('2026-05-10T20:30:00.000Z'),
        status: AdherenceStatus.LATE,
        taken_at: new Date('2026-05-10T21:05:00.000Z'),
      }),
      'Asia/Tehran',
    );

    // 20:30 UTC = 00:00 next day in Asia/Tehran (+03:30).
    expect(event.day_key).toBe('2026-05-11');
    expect(event.status).toEqual({
      code: 'late',
      label: 'با تأخیر مصرف شد',
      tone: 'warning',
    });
  });
});
