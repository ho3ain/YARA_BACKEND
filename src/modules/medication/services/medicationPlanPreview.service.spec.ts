import { buildMedicationReminderSchedule } from '../contracts/medication-plan-reminder.mapper';
import { MedicationPlanType } from '../contracts/medication-plan-schedule.contract';
import { ReminderScheduleUtil } from '../../reminder-core/utils/reminderSchedule.util';
import { MedicationPlanPreviewService } from './medicationPlanPreview.service';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';

describe('MedicationPlanPreviewService (authoritative next-5 preview)', () => {
  const reminderCore = {
    resolvePatientTimezone: jest.fn().mockResolvedValue('Asia/Tehran'),
  };
  const service = new MedicationPlanPreviewService(
    reminderCore as unknown as ReminderCoreService,
  );

  // A fixed future start date keeps the preview independent of "now".
  const futureStart = new Date(Date.now() + 30 * 86400000)
    .toISOString()
    .slice(0, 10);

  it('17. returns exactly the next 5 doses with local + UTC times', async () => {
    const res = await service.preview(
      'p1',
      {
        plan_type: MedicationPlanType.TWICE_DAILY,
        time_of_day: ['09:00', '21:00'],
        start_date: futureStart,
        quantity_per_dose: '1 قرص',
      },
      5,
    );

    expect(res.doses).toHaveLength(5);
    expect(res.timezone).toBe('Asia/Tehran');
    expect(res.doses[0].local_time).toBe('09:00:00');
    expect(res.doses[1].local_time).toBe('21:00:00');
    expect(res.doses[2].local_time).toBe('09:00:00');
    expect(res.doses[2].local_date).not.toBe(res.doses[0].local_date);
    for (const d of res.doses) expect(d.dose).toBe('1 قرص');
    // sequence + consistent UTC/local
    for (let i = 0; i < res.doses.length; i++) {
      expect(res.doses[i].sequence).toBe(i + 1);
      expect(new Date(res.doses[i].due_at).toISOString()).toBe(
        res.doses[i].due_at,
      );
    }
  });

  it('18. preview matches the real occurrence generator exactly', async () => {
    const dto = {
      plan_type: MedicationPlanType.MULTIPLE_TIMES_DAILY,
      time_of_day: ['08:00', '14:00', '21:00'],
      start_date: futureStart,
      quantity_per_dose: '2 قرص',
    };
    const res = await service.preview('p1', dto, 5);

    const schedule = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.MULTIPLE_TIMES_DAILY,
      time_of_day: ['08:00', '14:00', '21:00'],
      start_date: futureStart,
      quantity_per_dose: '2 قرص',
    });
    const now = new Date();
    const horizon = new Date(now.getTime() + 365 * 86400000);
    const real = ReminderScheduleUtil.generateOccurrences(
      schedule,
      'Asia/Tehran',
      now,
      horizon,
    ).slice(0, 5);

    expect(res.doses.map((d) => d.due_at)).toEqual(
      real.map((d) => d.toISOString()),
    );
  });

  it('weekly preview respects the weekday set', async () => {
    const res = await service.preview(
      'p1',
      {
        plan_type: MedicationPlanType.SPECIFIC_DAYS,
        specific_days: ['1', '3', '5'],
        time_of_day: ['09:30'],
        start_date: futureStart,
      },
      5,
    );
    for (const d of res.doses) expect([1, 3, 5]).toContain(d.weekday);
    for (const d of res.doses) expect(d.local_time).toBe('09:30:00');
  });

  it('cyclic preview skips the OFF portion', async () => {
    const res = await service.preview(
      'p1',
      {
        plan_type: MedicationPlanType.CYCLIC,
        cycle_on_days: 20,
        cycle_off_days: 10,
        time_of_day: ['09:00'],
        start_date: futureStart,
      },
      5,
    );
    // First cycle: 5 consecutive days from the start
    const days = res.doses.map((d) => d.local_date);
    for (let i = 1; i < days.length; i++) {
      const prev = new Date(days[i - 1] + 'T00:00:00Z');
      const cur = new Date(days[i] + 'T00:00:00Z');
      expect(cur.getTime() - prev.getTime()).toBe(86400000);
    }
  });

  it('PRN preview returns zero doses', async () => {
    const res = await service.preview(
      'p1',
      { plan_type: MedicationPlanType.AS_NEEDED },
      5,
    );
    expect(res.doses).toEqual([]);
  });

  it('preview honors an inclusive end_date exactly like real generation', async () => {
    const end = new Date(
      new Date(`${futureStart}T00:00:00Z`).getTime() + 86400000,
    )
      .toISOString()
      .slice(0, 10);
    const res = await service.preview(
      'p1',
      {
        plan_type: MedicationPlanType.TWICE_DAILY,
        time_of_day: ['09:00', '21:00'],
        start_date: futureStart,
        end_date: end,
      },
      5,
    );
    expect(res.doses).toHaveLength(4);
    expect(new Set(res.doses.map((dose) => dose.local_date))).toEqual(
      new Set([futureStart, end]),
    );
  });

  it('uses the patient timezone (no UTC fallback)', async () => {
    reminderCore.resolvePatientTimezone.mockResolvedValueOnce(
      'America/New_York',
    );
    const res = await service.preview(
      'p1',
      {
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['08:30'],
        start_date: futureStart,
      },
      1,
    );
    expect(res.timezone).toBe('America/New_York');
    expect(reminderCore.resolvePatientTimezone).toHaveBeenCalledWith('p1');
    expect(res.doses[0].local_time).toBe('08:30:00');
  });
});
