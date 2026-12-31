import {
  ProgressMedicationAggregationService,
  recordedAdherenceLabel,
  recordedAtOf,
  recordedDosage,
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
    dosage_form: 'قرص',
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

  it('uses the recorded action time in the subject timezone, not the scheduled time', () => {
    const event = service['toEvent'](
      doseRow({
        // 20:30 UTC = 00:00 next day in Asia/Tehran (+03:30).
        expected_at: new Date('2026-05-10T20:30:00.000Z'),
        status: AdherenceStatus.LATE,
        taken_at: new Date('2026-05-10T21:05:00.000Z'),
        intake_log_id: 'intake-1',
        intake_dose_taken: 2,
        intake_note: 'با شام خوردم',
      }),
      'Asia/Tehran',
    );

    // 21:05 UTC = 00:35 on 2026-05-11 in Asia/Tehran.
    expect(event.day_key).toBe('2026-05-11');
    expect(event.time).toBe('00:35');
    expect(event.recorded_time).toBe('00:35');
    expect(event.recorded_at).toBe('2026-05-10T21:05:00.000Z');
    expect(event.status).toEqual({
      code: 'late',
      label: 'مصرف شد (با تأخیر)',
      tone: 'warning',
    });
    expect(event.primary_value).toBe('2 قرص');
    expect(event.note).toBe('با شام خوردم');
    expect(event.fields).toEqual(
      expect.arrayContaining([
        { key: 'dose', label: 'دوز', value: '2 قرص' },
        { key: 'scheduled', label: 'ساعت مقرر', value: '08:00' },
      ]),
    );
  });

  it('uses intake created_at as the action instant for MISSED/SKIPPED actions', () => {
    const event = service['toEvent'](
      doseRow({
        status: AdherenceStatus.SKIPPED,
        taken_at: null,
        intake_taken_at: null,
        intake_created_at: new Date('2026-05-11T12:20:00.000Z'),
        intake_note: 'با پزشک مشورت شد',
      }),
      'Asia/Tehran',
    );
    expect(event.time).toBe('15:50');
    expect(event.status?.label).toBe('مصرف نشد');
    expect(event.note).toBe('با پزشک مشورت شد');
  });
});

describe('recorded-only helpers', () => {
  it('falls back to the expected_at instant only when nothing was recorded', () => {
    const expected = new Date('2026-05-11T04:30:00.000Z');
    expect(recordedAtOf(doseRow({ expected_at: expected }))).toEqual(expected);
    expect(
      recordedAtOf(
        doseRow({
          expected_at: expected,
          intake_created_at: new Date('2026-05-11T06:00:00.000Z'),
        }),
      ),
    ).toEqual(new Date('2026-05-11T06:00:00.000Z'));
  });

  it('labels user-recorded outcomes as consumed / not consumed', () => {
    expect(recordedAdherenceLabel(AdherenceStatus.TAKEN).label).toBe('مصرف شد');
    expect(recordedAdherenceLabel(AdherenceStatus.MISSED).label).toBe(
      'مصرف نشد',
    );
    expect(recordedAdherenceLabel(AdherenceStatus.SKIPPED).label).toBe(
      'مصرف نشد',
    );
  });

  it('formats the recorded dose with its dosage form', () => {
    expect(recordedDosage(doseRow({ intake_dose_taken: 2 }))).toBe('2 قرص');
    expect(
      recordedDosage(
        doseRow({ intake_dose_taken: null, quantity_per_dose: '5' }),
      ),
    ).toBe('5 قرص');
    expect(
      recordedDosage(
        doseRow({
          dosage_form: 'میلی‌لیتر',
          intake_dose_taken: null,
          quantity_per_dose: '5',
        }),
      ),
    ).toBe('5 میلی‌لیتر');
  });
});

describe('ProgressMedicationAggregationService.aggregate (recorded only)', () => {
  it('includes only user-recorded actions in the report list, never pending or auto-missed doses', async () => {
    const service = new ProgressMedicationAggregationService(
      {} as never,
      {} as never,
    );
    const range = {
      from: new Date('2026-05-05T00:00:00.000Z'),
      to: new Date('2026-05-12T00:00:00.000Z'),
      from_day_key: '2026-05-05',
      to_day_key: '2026-05-12',
      days: 8,
      range: 'last_7_days',
    };
    // Charts keep the full expected-dose set (pending included), while the list
    // is fed strictly by the operational intake log.
    jest.spyOn(service, 'fetchDoses').mockResolvedValue([
      doseRow({ adherence_id: 'a-taken', status: AdherenceStatus.TAKEN }),
      doseRow({
        adherence_id: 'a-pending',
        status: AdherenceStatus.PENDING,
      }),
      doseRow({
        adherence_id: 'a-auto-missed',
        status: AdherenceStatus.MISSED,
      }),
    ]);
    jest.spyOn(service, 'fetchRecordedEvents').mockResolvedValue([
      doseRow({
        adherence_id: 'intake-1',
        status: AdherenceStatus.TAKEN,
        intake_log_id: 'intake-1',
        intake_dose_taken: 2,
        intake_note: 'بعد از غذا',
        taken_at: new Date('2026-05-10T06:10:00.000Z'),
      }),
    ]);

    const result = await service.aggregate({} as never, range, 50);

    expect(result.event_count).toBe(1);
    expect(result.days).toEqual([
      {
        day_key: '2026-05-10',
        event_count: 1,
        events: [
          expect.objectContaining({
            id: 'intake-1',
            note: 'بعد از غذا',
            primary_value: '2 قرص',
          }),
        ],
      },
    ]);
    expect(result.charts[0].summary.value).not.toBeNull();
  });
});
