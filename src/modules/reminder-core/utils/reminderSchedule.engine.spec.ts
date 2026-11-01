import { BadRequestException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { ReminderScheduleUtil } from './reminderSchedule.util';
import {
  normalizeReminderSchedule,
  validateReminderSchedule,
} from '../contracts/reminder-schedule.contract';

/**
 * Schedule ENGINE tests (the canonical occurrence generator).
 *
 * All tests use explicit from/to windows — no wall-clock dependence, so
 * the suite is deterministic forever.
 *
 * Timezone strategy under test: times are wall-clock values in the
 * reminder's IANA zone; stored/compared instants are UTC.
 */
const TEHRAN = 'Asia/Tehran'; // UTC+3:30, no DST
const NY = 'America/New_York';

function gen(
  config: Record<string, unknown>,
  fromIso: string,
  days = 30,
  tz = TEHRAN,
): Date[] {
  const from = new Date(fromIso);
  const to = new Date(from.getTime() + days * 86400000);
  return ReminderScheduleUtil.generateOccurrences(config, tz, from, to);
}

const localDate = (d: Date, tz: string) =>
  DateTime.fromJSDate(d).setZone(tz).toFormat('yyyy-MM-dd');
const localTime = (d: Date, tz: string) =>
  DateTime.fromJSDate(d).setZone(tz).toFormat('HH:mm:ss');

describe('ReminderScheduleUtil.generateOccurrences (engine)', () => {
  it('1. once daily: one occurrence at the exact configured time', () => {
    const times = gen(
      {
        type: 'once_daily',
        times: ['08:30:00'],
        start_at: '2026-09-01T08:30:00',
      },
      '2026-09-01T00:00:00Z', // 03:30 Tehran, before first dose
    );
    expect(times.length).toBe(30);
    // 08:30 Tehran = 05:00 UTC — exact time preserved
    expect(times[0].toISOString()).toBe('2026-09-01T05:00:00.000Z');
    expect(times[1].toISOString()).toBe('2026-09-02T05:00:00.000Z');
    expect(times[29].toISOString()).toBe('2026-09-30T05:00:00.000Z');
    for (const t of times) expect(localTime(t, TEHRAN)).toBe('08:30:00');
  });

  it('2. twice daily (multiple 2): both times every day', () => {
    const times = gen(
      {
        type: 'multiple_times_daily',
        times: ['09:00:00', '21:00:00'],
        start_at: '2026-09-01T09:00:00',
      },
      '2026-09-01T00:00:00Z',
      3,
    );
    // Window 09-01T00:00Z .. 09-04T00:00Z => both times on 3 full days
    const expected = [
      '2026-09-01T05:30:00.000Z',
      '2026-09-01T17:30:00.000Z',
      '2026-09-02T05:30:00.000Z',
      '2026-09-02T17:30:00.000Z',
      '2026-09-03T05:30:00.000Z',
      '2026-09-03T17:30:00.000Z',
    ];
    expect(times.map((t) => t.toISOString())).toEqual(expected);
  });

  it('3. PRN (as_needed) produces NO scheduled occurrences', () => {
    const times = gen({ type: 'as_needed' }, '2026-09-01T00:00:00Z');
    expect(times).toEqual([]);
  });

  it('4. interval every 8 hours follows the configured interval', () => {
    const times = gen(
      {
        type: 'interval',
        interval_count: 8,
        interval_unit: 'hour',
        start_at: '2026-09-01T08:00:00',
      },
      '2026-09-01T00:00:00Z',
      3,
    );
    // 08:00 / 16:00 / 00:00 wall clock = 04:30 / 12:30 / 20:30 UTC
    // Window 09-01T00:00Z .. 09-04T00:00Z => 9 occurrences
    expect(times.map((t) => localTime(t, TEHRAN))).toEqual([
      '08:00:00',
      '16:00:00',
      '00:00:00',
      '08:00:00',
      '16:00:00',
      '00:00:00',
      '08:00:00',
      '16:00:00',
      '00:00:00',
    ]);
    expect(times[0].toISOString()).toBe('2026-09-01T04:30:00.000Z');
  });

  it('continues a 30-minute interval anchored more than 100000 steps ago', () => {
    const cfg = {
      type: 'interval',
      interval_count: 30,
      interval_unit: 'minute',
      start_at: '2010-01-01T08:00:00',
    };
    const times = ReminderScheduleUtil.generateOccurrences(
      cfg,
      'Asia/Tehran',
      new Date('2026-09-01T04:30:00Z'),
      new Date('2026-09-01T05:30:00Z'),
    );
    expect(times.map((d) => d.toISOString())).toEqual([
      '2026-09-01T04:30:00.000Z',
      '2026-09-01T05:00:00.000Z',
      '2026-09-01T05:30:00.000Z',
    ]);
  });

  it('5. interval every 3 days', () => {
    const times = gen(
      {
        type: 'interval',
        interval_count: 3,
        interval_unit: 'day',
        start_at: '2026-09-01T10:00:00',
      },
      '2026-09-01T00:00:00Z',
      10,
    );
    expect(times.map((t) => localDate(t, TEHRAN))).toEqual([
      '2026-09-01',
      '2026-09-04',
      '2026-09-07',
      '2026-09-10',
    ]);
    for (const t of times) expect(localTime(t, TEHRAN)).toBe('10:00:00');
  });

  it('6. interval every month survives the year boundary', () => {
    const times = gen(
      {
        type: 'interval',
        interval_count: 1,
        interval_unit: 'month',
        start_at: '2026-11-15T09:00:00',
      },
      '2026-11-01T00:00:00Z',
      400,
    );
    // 400-day window (2026-11-01 .. 2027-11-03) => 13 monthly occurrences
    expect(times.map((t) => localDate(t, TEHRAN))).toEqual([
      '2026-11-15',
      '2026-12-15',
      '2027-01-15',
      '2027-02-15',
      '2027-03-15',
      '2027-04-15',
      '2027-05-15',
      '2027-06-15',
      '2027-07-15',
      '2027-08-15',
      '2027-09-15',
      '2027-10-15',
      '2027-11-15',
    ]);
  });

  it('6b. monthly interval keeps the anchor day after a shorter month', () => {
    const times = gen(
      {
        type: 'interval',
        interval_count: 1,
        interval_unit: 'month',
        start_at: '2027-01-31T09:00:00',
      },
      '2027-01-01T00:00:00Z',
      200,
    );
    expect(times.map((t) => localDate(t, TEHRAN))).toEqual([
      '2027-01-31',
      '2027-02-28', // clamped to February's last valid day
      '2027-03-31', // anchor day restored; no cumulative drift to Mar 28
      '2027-04-30',
      '2027-05-31',
      '2027-06-30',
    ]);
  });

  it('7. multiple times daily (3) at exactly the configured times', () => {
    const times = gen(
      {
        type: 'multiple_times_daily',
        times: ['08:00:00', '14:00:00', '21:00:00'],
        start_at: '2026-09-01T08:00:00',
      },
      '2026-09-01T00:00:00Z',
      2,
    );
    expect(times.map((t) => localTime(t, TEHRAN))).toEqual([
      '08:00:00',
      '14:00:00',
      '21:00:00',
      '08:00:00',
      '14:00:00',
      '21:00:00',
    ]);
  });

  it('8. multiple times daily (10) generates all ten times', () => {
    const times = Array.from(
      { length: 10 },
      (_, i) => `${String(i).padStart(2, '0')}:15:00`,
    );
    const occurrences = gen(
      {
        type: 'multiple_times_daily',
        times,
        start_at: '2026-09-01T00:00:00',
      },
      '2026-09-01T00:00:00Z',
      1,
    );
    // The 09-01 00:15-03:15 instants fall before the window start (Tehran
    // is UTC+3:30), so the window holds 09-01 04:15..09:15 plus 09-02
    // 00:15..03:15 — still exactly ten occurrences, all configured times.
    expect(occurrences.length).toBe(10);
    expect(occurrences.map((t) => localTime(t, TEHRAN))).toEqual([
      '04:15:00',
      '05:15:00',
      '06:15:00',
      '07:15:00',
      '08:15:00',
      '09:15:00',
      '00:15:00',
      '01:15:00',
      '02:15:00',
      '03:15:00',
    ]);
    const distinct = new Set(occurrences.map((t) => localTime(t, TEHRAN)));
    expect(distinct.size).toBe(10);
  });

  it('9. specific weekdays (Mon/Wed/Fri) only on those days', () => {
    // 2026-09-01 is a Tuesday.
    const times = gen(
      {
        type: 'specific_days',
        specific_days: ['1', '3', '5'],
        times: ['09:15:00'],
        start_at: '2026-09-01T00:00:00',
      },
      '2026-09-01T00:00:00Z',
      14,
    );
    const dates = times.map((t) => localDate(t, TEHRAN));
    expect(dates).toEqual([
      '2026-09-02', // Wed
      '2026-09-04', // Fri
      '2026-09-07', // Mon
      '2026-09-09', // Wed
      '2026-09-11', // Fri
      '2026-09-14', // Mon
    ]);
    for (const t of times) expect(localTime(t, TEHRAN)).toBe('09:15:00');
    // Accept weekday aliases too
    const aliased = gen(
      {
        type: 'specific_days',
        specific_days: ['mon', 'wed', 'fri'],
        times: ['09:15:00'],
        start_at: '2026-09-01T00:00:00',
      },
      '2026-09-01T00:00:00Z',
      14,
    );
    expect(aliased.map((t) => t.toISOString())).toEqual(
      times.map((t) => t.toISOString()),
    );
  });

  it('10. cyclic 20 ON / 10 OFF: reminders only in the ON portion of each 30-day cycle', () => {
    // Cycle starts 2026-09-01: days 1-20 ON, 21-30 OFF.
    const times = gen(
      {
        type: 'cyclic',
        cycle_on_days: 20,
        cycle_off_days: 10,
        times: ['09:00:00'],
        start_at: '2026-09-01T00:00:00',
      },
      '2026-09-01T00:00:00Z',
      35,
    );
    const dates = times.map((t) => localDate(t, TEHRAN));
    // Sep 1-20 (cycle ON) + Oct 1-5 (next cycle ON portion within window)
    expect(dates.length).toBe(25);
    expect(dates[0]).toBe('2026-09-01');
    expect(dates[19]).toBe('2026-09-20');
    expect(dates[20]).toBe('2026-10-01');
    expect(dates[24]).toBe('2026-10-05');
    expect(dates.includes('2026-09-21')).toBe(false);
    expect(dates.includes('2026-09-30')).toBe(false);
    expect(dates.includes('2026-10-06')).toBe(false);
  });

  it('11. cyclic 15/15 alternates correctly', () => {
    const times = gen(
      {
        type: 'cyclic',
        cycle_on_days: 15,
        cycle_off_days: 15,
        times: ['08:00:00'],
        start_at: '2026-09-01T00:00:00',
      },
      '2026-09-01T00:00:00Z',
      31,
    );
    const dates = times.map((t) => localDate(t, TEHRAN));
    // Sep 1-15 (ON) + Oct 1 (first day of the next ON portion)
    expect(dates).toHaveLength(16);
    expect(dates[0]).toBe('2026-09-01');
    expect(dates[14]).toBe('2026-09-15');
    expect(dates[15]).toBe('2026-10-01');
    expect(dates.includes('2026-09-16')).toBe(false);
  });

  it('11b. cyclic 21 ON / 7 OFF repeats on a 28-day cycle', () => {
    const times = gen(
      {
        type: 'cyclic',
        cycle_on_days: 21,
        cycle_off_days: 7,
        times: ['08:00:00'],
        start_at: '2026-09-01T00:00:00',
      },
      '2026-09-01T00:00:00Z',
      30,
    );
    const dates = times.map((t) => localDate(t, TEHRAN));
    expect(dates[0]).toBe('2026-09-01');
    expect(dates[20]).toBe('2026-09-21');
    expect(dates).not.toContain('2026-09-22');
    expect(dates).not.toContain('2026-09-28');
    expect(dates[21]).toBe('2026-09-29'); // day 29 starts the next ON phase
  });

  it('15. no occurrence before the start date', () => {
    const times = gen(
      {
        type: 'once_daily',
        times: ['08:30:00'],
        start_at: '2026-09-10T08:30:00',
      },
      '2026-09-01T00:00:00Z',
      30,
    );
    expect(times[0].toISOString()).toBe('2026-09-10T05:00:00.000Z');
  });

  it('16. configured times are authoritative (no server-default shift)', () => {
    const times = gen(
      {
        type: 'multiple_times_daily',
        times: ['05:05:00', '23:59:00'],
        start_at: '2026-09-01T05:05:00',
      },
      '2026-09-01T00:00:00Z',
      2,
    );
    expect(times.map((t) => localTime(t, TEHRAN))).toEqual([
      '05:05:00',
      '23:59:00',
      '05:05:00',
      '23:59:00',
    ]);
  });

  it('17. timezone: same wall time in different zones maps to different UTC instants', () => {
    const cfg = {
      type: 'once_daily',
      times: ['08:30:00'],
      start_at: '2026-09-01T08:30:00',
    };
    const tehran = gen(cfg, '2026-09-01T00:00:00Z', 1, TEHRAN);
    // Sao Paulo is UTC-3 on 2026-09-01 (no DST)
    const saoPaulo = gen(cfg, '2026-09-01T00:00:00Z', 1, 'America/Sao_Paulo');
    expect(tehran[0].toISOString()).toBe('2026-09-01T05:00:00.000Z');
    expect(saoPaulo[0].toISOString()).toBe('2026-09-01T11:30:00.000Z');
    for (const t of saoPaulo)
      expect(localTime(t, 'America/Sao_Paulo')).toBe('08:30:00');
  });

  it('18. timezone: DST transition keeps the local wall time stable', () => {
    // US DST ends 2026-11-01 02:00. Before: EDT (UTC-4), after: EST (UTC-5).
    const times = gen(
      {
        type: 'once_daily',
        times: ['08:30:00'],
        start_at: '2026-10-25T08:30:00',
      },
      '2026-10-25T00:00:00Z',
      10,
      NY,
    );
    for (const t of times) expect(localTime(t, NY)).toBe('08:30:00');
    // Oct 25 is EDT: 08:30 -> 12:30Z ; Nov 2 is EST: 08:30 -> 13:30Z
    const oct25 = times.find((t) => localDate(t, NY) === '2026-10-25') as Date;
    const nov2 = times.find((t) => localDate(t, NY) === '2026-11-02') as Date;
    expect(oct25.toISOString()).toBe('2026-10-25T12:30:00.000Z');
    expect(nov2.toISOString()).toBe('2026-11-02T13:30:00.000Z');
  });

  it('20. weekend override replaces times only on configured weekend days', () => {
    // 2026-09-01 is a Tuesday; Friday=5 (09-04) and Saturday=6 (09-05).
    const times = gen(
      {
        type: 'once_daily',
        times: ['08:00:00'],
        weekend_days: ['5', '6'],
        weekend_times: ['10:00:00', '22:00:00'],
        start_at: '2026-09-01T08:00:00',
      },
      '2026-09-01T00:00:00Z',
      7,
    );
    const byDay = new Map<string, string[]>();
    for (const t of times) {
      const day = localDate(t, TEHRAN);
      byDay.set(day, [...(byDay.get(day) ?? []), localTime(t, TEHRAN)]);
    }
    expect(byDay.get('2026-09-01')).toEqual(['08:00:00']);
    expect(byDay.get('2026-09-03')).toEqual(['08:00:00']);
    expect(byDay.get('2026-09-04')).toEqual(['10:00:00', '22:00:00']);
    expect(byDay.get('2026-09-05')).toEqual(['10:00:00', '22:00:00']);
    expect(byDay.get('2026-09-06')).toEqual(['08:00:00']);
    expect(byDay.get('2026-09-07')).toEqual(['08:00:00']);
  });

  it('21. a plan starting on a configured weekend day uses weekend times from day one', () => {
    const times = gen(
      {
        type: 'once_daily',
        times: ['08:00:00'],
        weekend_days: ['5'],
        weekend_times: ['11:00:00'],
        start_at: '2026-09-04T08:00:00',
      },
      '2026-09-04T00:00:00Z',
      2,
    );
    expect(localDate(times[0], TEHRAN)).toBe('2026-09-04');
    expect(localTime(times[0], TEHRAN)).toBe('11:00:00');
    expect(localTime(times[1], TEHRAN)).toBe('08:00:00');
  });

  it('19. repeated generation is deterministic (idempotent computation)', () => {
    const cfg = {
      type: 'multiple_times_daily',
      times: ['08:00:00', '14:00:00', '21:00:00'],
      start_at: '2026-09-01T08:00:00',
    };
    const a = gen(cfg, '2026-09-01T00:00:00Z', 30).map((t) => t.toISOString());
    const b = gen(cfg, '2026-09-01T00:00:00Z', 30).map((t) => t.toISOString());
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length); // no duplicates within a set
  });
});

describe('validateReminderSchedule / normalizeReminderSchedule (validation)', () => {
  const normalize = (cfg: Record<string, unknown>) =>
    normalizeReminderSchedule(cfg, new Date('2026-09-01T00:00:00Z'));

  it('12. accepts independent cyclic phases (21/7 and 20/11 have no fixed total)', () => {
    expect(() =>
      validateReminderSchedule(
        normalize({
          type: 'cyclic',
          cycle_on_days: 21,
          cycle_off_days: 7,
          times: ['09:00:00'],
          start_at: '2026-09-01T00:00:00',
        }),
      ),
    ).not.toThrow();
    expect(() =>
      validateReminderSchedule(
        normalize({
          type: 'cyclic',
          cycle_on_days: 20,
          cycle_off_days: 11,
          times: ['09:00:00'],
          start_at: '2026-09-01T00:00:00',
        }),
      ),
    ).not.toThrow();
    expect(() =>
      normalize({
        type: 'cyclic',
        cycle_on_days: 3651,
        cycle_off_days: 7,
        times: ['09:00:00'],
        start_at: '2026-09-01T00:00:00',
      }),
    ).toThrow(BadRequestException);
  });

  it('accepts cyclic 20/10 and 15/15', () => {
    expect(() =>
      validateReminderSchedule(
        normalize({
          type: 'cyclic',
          cycle_on_days: 20,
          cycle_off_days: 10,
          times: ['09:00:00'],
          start_at: '2026-09-01T00:00:00',
        }),
      ),
    ).not.toThrow();
    expect(() =>
      validateReminderSchedule(
        normalize({
          type: 'cyclic',
          cycle_on_days: 15,
          cycle_off_days: 15,
          times: ['09:00:00'],
          start_at: '2026-09-01T00:00:00',
        }),
      ),
    ).not.toThrow();
  });

  it('13. rejects invalid interval values', () => {
    expect(() =>
      normalize({
        type: 'interval',
        interval_count: 0,
        interval_unit: 'hour',
        start_at: '2026-09-01T08:00:00',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalize({
        type: 'interval',
        interval_count: 999,
        interval_unit: 'hour',
        start_at: '2026-09-01T08:00:00',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalize({
        type: 'interval',
        interval_count: 10,
        interval_unit: 'day',
        start_at: '2026-09-01T08:00:00',
      }),
    ).not.toThrow();
  });

  it('engine accepts up to 24 times; 25 rejected (medication limits remain separate)', () => {
    expect(() =>
      normalize({
        type: 'multiple_times_daily',
        times: ['08:00:00', '09:00:00'],
        start_at: '2026-09-01T08:00:00',
      }),
    ).not.toThrow();
    const twentyFour = Array.from(
      { length: 24 },
      (_, i) => `${String(i).padStart(2, '0')}:00:00`,
    );
    expect(() => normalize({ type: 'daily', times: twentyFour })).not.toThrow();
    const twentyFive = [...twentyFour, '00:30:00'];
    expect(() =>
      normalize({
        type: 'multiple_times_daily',
        times: twentyFive,
        start_at: '2026-09-01T00:00:00',
      }),
    ).toThrow(BadRequestException);
  });

  it('generates all interval wall-clock times on every second local day across DST', () => {
    const result = ReminderScheduleUtil.generateOccurrences(
      {
        type: 'interval',
        interval_count: 2,
        interval_unit: 'day',
        interval_times: ['08:00', '20:00'],
        start_at: '2026-03-07T00:00:00',
      },
      NY,
      new Date('2026-03-07T00:00:00Z'),
      new Date('2026-03-12T00:00:00Z'),
    );
    expect(
      result.map((d) => `${localDate(d, NY)} ${localTime(d, NY)}`),
    ).toEqual([
      '2026-03-07 08:00:00',
      '2026-03-07 20:00:00',
      '2026-03-09 08:00:00',
      '2026-03-09 20:00:00',
      '2026-03-11 08:00:00',
      '2026-03-11 20:00:00',
    ]);
  });
  it('generates 24 distinct occurrences in one active interval day', () => {
    const times = Array.from(
      { length: 24 },
      (_, i) => `${String(i).padStart(2, '0')}:00`,
    );
    const result = ReminderScheduleUtil.generateOccurrences(
      {
        type: 'interval',
        interval_count: 2,
        interval_unit: 'day',
        interval_times: times,
        start_at: '2026-09-01T00:00:00',
      },
      TEHRAN,
      new Date('2026-08-31T20:30:00Z'),
      new Date('2026-09-01T20:29:59Z'),
    );
    expect(result).toHaveLength(24);
    expect(new Set(result.map((d) => d.getTime())).size).toBe(24);
  });
  it('rejects missing, duplicate and excessive interval times', () => {
    const base = {
      type: 'interval',
      interval_count: 2,
      interval_unit: 'day',
      start_at: '2026-09-01T00:00:00',
    };
    expect(() => normalize({ ...base, interval_times: [] })).toThrow();
    expect(() =>
      normalize({ ...base, interval_times: ['08:00', '08:00:00'] }),
    ).toThrow();
    expect(() =>
      normalize({
        ...base,
        interval_times: [
          ...Array.from(
            { length: 24 },
            (_, i) => `${String(i).padStart(2, '0')}:00`,
          ),
          '00:30',
        ],
      }),
    ).toThrow();
  });

  it('rejects malformed and duplicate daily times', () => {
    expect(() =>
      normalize({
        type: 'multiple_times_daily',
        times: ['08:00', '08:00:00'],
        start_at: '2026-09-01T08:00:00',
      }),
    ).toThrow(/duplicate times/);
    expect(() =>
      normalize({
        type: 'specific_days',
        specific_days: ['1'],
        times: ['25:00'],
        start_at: '2026-09-01T00:00:00',
      }),
    ).toThrow(/strict HH:mm/);
  });

  it('rejects invalid weekday selections', () => {
    expect(() =>
      normalize({
        type: 'specific_days',
        specific_days: ['bogus'],
        times: ['09:00:00'],
        start_at: '2026-09-01T00:00:00',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalize({
        type: 'specific_days',
        specific_days: ['8'],
        times: ['09:00:00'],
        start_at: '2026-09-01T00:00:00',
      }),
    ).toThrow(BadRequestException);
    // Valid: numeric + aliases canonicalized
    const ok = normalize({
      type: 'specific_days',
      specific_days: ['5', 'mon'],
      times: ['09:00:00'],
      start_at: '2026-09-01T00:00:00',
    });
    expect(ok.specific_days).toEqual(['1', '5']);
  });

  it('rejects weekend times on interval and as-needed schedules', () => {
    expect(() =>
      normalize({
        type: 'interval',
        frequency_count: 8,
        frequency_unit: 'hour',
        times: ['08:00:00'],
        weekend_days: ['5'],
        weekend_times: ['10:00:00'],
        start_at: '2026-09-01T08:00:00',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalize({
        type: 'as_needed',
        weekend_days: ['5'],
        weekend_times: ['10:00:00'],
        start_at: '2026-09-01T08:00:00',
      }),
    ).toThrow(BadRequestException);
  });

  it('requires weekend days and times together and overlapping specific days', () => {
    expect(() =>
      normalize({
        type: 'once_daily',
        times: ['08:00:00'],
        weekend_days: ['5'],
        start_at: '2026-09-01T08:00:00',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalize({
        type: 'specific_days',
        specific_days: ['1'],
        times: ['08:00:00'],
        weekend_days: ['5'],
        weekend_times: ['10:00:00'],
        start_at: '2026-09-01T08:00:00',
      }),
    ).toThrow(BadRequestException);
    const ok = normalize({
      type: 'specific_days',
      specific_days: ['1', '5'],
      times: ['08:00:00'],
      weekend_days: ['5'],
      weekend_time_of_day: ['10:00'],
      start_at: '2026-09-01T08:00:00',
    });
    expect(ok.weekend_days).toEqual(['5']);
    expect(ok.weekend_times).toEqual(['10:00']);
  });
});
