import { DateTime } from 'luxon';

import {
  currentMonthKey,
  dayEndUtc,
  dayStartUtc,
  resolveTimezone,
  toLocalDayKey,
  toLocalMonthKey,
  toLocalTime,
} from './timezone.util';
import {
  groupEventsByDayKeys,
  monthsFromEvents,
  roundTo,
  toMonthInfos,
} from './day-bucket.util';
import { ProgressEvent } from './progress.types';

/**
 * Timezone foundation tests for the Progress screen.
 *
 * Every day group, chart bucket and exported PDF month is produced by the
 * functions below, so a bug here shows up as "wrong day" in the UI *and* in the
 * emailed report at the same time. The oracle is luxon (an independent
 * implementation) plus the IANA rules for zones that observe DST — never our
 * own arithmetic.
 */

const event = (over: Partial<ProgressEvent>): ProgressEvent => ({
  id: Math.random().toString(36).slice(2),
  tab: 'medications',
  kind: 'dose',
  title: 'متوپرولول',
  at: '2026-08-02T03:30:00.000Z',
  day_key: '2026-08-02',
  time: '07:00',
  fields: [],
  ...over,
});

/** Tehran is UTC+3:30 year-round (DST was abolished in 2022). */
describe('timezone conversions', () => {
  it('defaults an unusable stored timezone to Asia/Tehran', () => {
    expect(resolveTimezone(null)).toBe('Asia/Tehran');
    expect(resolveTimezone('')).toBe('Asia/Tehran');
    expect(resolveTimezone('Mars/Olympus_Mons')).toBe('Asia/Tehran');
    expect(resolveTimezone('Asia/Tehran')).toBe('Asia/Tehran');
  });

  it('buckets an instant by the subject day, not the server day', () => {
    // A late-evening UTC instant is already tomorrow in Tehran: the classic
    // "my dose moved to another day" bug.
    expect(toLocalDayKey('2026-08-01T20:29:00Z', 'Asia/Tehran')).toBe(
      '2026-08-01',
    );
    expect(toLocalDayKey('2026-08-01T20:30:00Z', 'Asia/Tehran')).toBe(
      '2026-08-02',
    );
    // Early-morning UTC is already the new Tehran day (06:59 local), which is
    // exactly where a UTC-midnight-based grouping would report the wrong day.
    expect(toLocalDayKey('2026-08-02T03:29:00Z', 'Asia/Tehran')).toBe(
      '2026-08-02',
    );
    expect(toLocalDayKey('2026-08-01T23:59:00Z', 'Asia/Tehran')).toBe(
      '2026-08-02',
    );
    // The same instants split the other way in New York.
    expect(toLocalDayKey('2026-08-01T20:30:00Z', 'America/New_York')).toBe(
      '2026-08-01',
    );
    expect(toLocalDayKey('2026-08-01T03:00:00Z', 'America/New_York')).toBe(
      '2026-07-31',
    );
    // A Date instance must be read as the instant it is, never as local wall time.
    expect(
      toLocalDayKey(new Date('2026-08-02T00:00:00Z'), 'Pacific/Kiritimati'),
    ).toBe('2026-08-02');
  });

  it('renders local wall-clock time for the list cards', () => {
    expect(toLocalTime('2026-08-02T03:30:00Z', 'Asia/Tehran')).toBe('07:00');
    expect(toLocalTime('2026-08-02T03:30:00Z', 'America/New_York')).toBe(
      '23:30',
    );
  });

  it('builds a whole local day window and never overlaps the next one', () => {
    const start = dayStartUtc('2026-08-02', 'Asia/Tehran');
    const end = dayEndUtc('2026-08-02', 'Asia/Tehran');
    // 00:00 in Tehran is 20:30Z on 1 August — a UTC-only query would miss every
    // dose scheduled between midnight and 03:30.
    expect(start.toISOString()).toBe('2026-08-01T20:30:00.000Z');
    expect(end.toISOString()).toBe('2026-08-02T20:29:59.999Z');
    expect(end.getTime() - start.getTime()).toBe(24 * 3600_000 - 1);

    // A 25-hour DST fall-back day still covers its own calendar day exactly
    // once, and the next day starts on the following second: no gap, no overlap.
    const nyStart = dayStartUtc('2026-11-01', 'America/New_York');
    const nyEnd = dayEndUtc('2026-11-01', 'America/New_York');
    expect(toLocalDayKey(nyStart, 'America/New_York')).toBe('2026-11-01');
    expect(toLocalDayKey(nyEnd, 'America/New_York')).toBe('2026-11-01');
    expect(nyEnd.getTime() - nyStart.getTime()).toBe(25 * 3600_000 - 1);
    expect(dayStartUtc('2026-11-02', 'America/New_York').getTime()).toBe(
      nyEnd.getTime() + 1,
    );
    // Spring-forward day is 23 hours.
    expect(
      dayEndUtc('2026-03-08', 'America/New_York').getTime() -
        dayStartUtc('2026-03-08', 'America/New_York').getTime(),
    ).toBe(23 * 3600_000 - 1);
  });

  it('reports the current month in the subject timezone', () => {
    const tehranLateAug = DateTime.fromObject(
      { year: 2026, month: 8, day: 31, hour: 23, minute: 45 },
      { zone: 'Asia/Tehran' },
    );
    // 23:45 in Tehran is 20:15Z on 30 August in UTC: a different month.
    expect(tehranLateAug.toUTC().toFormat('yyyy-MM')).toBe('2026-08');
    expect(toLocalMonthKey(tehranLateAug.toJSDate(), 'Asia/Tehran')).toBe(
      '2026-08',
    );
    const tehranMidnight = tehranLateAug.plus({ minutes: 30 });
    expect(tehranMidnight.toFormat('yyyy-MM')).toBe('2026-09');
    expect(toLocalMonthKey(tehranMidnight.toJSDate(), 'Asia/Tehran')).toBe(
      '2026-09',
    );
    expect(toLocalMonthKey(tehranMidnight.toJSDate(), 'UTC')).toBe('2026-08');

    expect(currentMonthKey('Asia/Tehran')).toMatch(/^\d{4}-\d{2}$/);
    expect(currentMonthKey('Asia/Tehran')).toBe(
      DateTime.now().setZone('Asia/Tehran').toFormat('yyyy-MM'),
    );
  });
});

describe('day/month bucketing', () => {
  const tehranised = (instants: string[]): ProgressEvent[] =>
    instants.map((at) => ({
      ...event({ at }),
      day_key: toLocalDayKey(at, 'Asia/Tehran'),
      time: toLocalTime(at, 'Asia/Tehran'),
    }));

  it('groups events under the day key computed from the subject timezone', () => {
    const events = tehranised([
      '2026-08-01T20:29:00Z', // 22:59 Aug 1 in Tehran
      '2026-08-01T20:30:00Z', // 00:00 Aug 2 in Tehran
      '2026-08-02T03:30:00Z', // 07:00 Aug 2
    ]);
    expect(events.map((e) => e.day_key)).toEqual([
      '2026-08-01',
      '2026-08-02',
      '2026-08-02',
    ]);

    const groups = groupEventsByDayKeys(events, [
      '2026-07-31',
      '2026-08-01',
      '2026-08-02',
    ]);
    // Newest day first, and no empty day rows in the list view.
    expect(groups.map((g) => [g.day_key, g.event_count])).toEqual([
      ['2026-08-02', 2],
      ['2026-08-01', 1],
    ]);
  });

  it('keeps empty days only when the caller needs a continuous axis', () => {
    const events = tehranised(['2026-08-02T03:30:00Z']);
    const keys = ['2026-07-31', '2026-08-01', '2026-08-02'];
    expect(
      groupEventsByDayKeys(events, keys, { includeEmptyDays: true }).map(
        (g) => [g.day_key, g.event_count],
      ),
    ).toEqual([
      ['2026-08-02', 1],
      ['2026-08-01', 0],
      ['2026-07-31', 0],
    ]);
  });

  it('clips the payload but reports the true per-day count', () => {
    const events = [
      event({ day_key: '2026-08-02', time: '07:00' }),
      event({ day_key: '2026-08-02', time: '22:15' }),
      event({ day_key: '2026-08-02', time: '13:40' }),
    ];
    const [group] = groupEventsByDayKeys(events, ['2026-08-02'], {
      limitPerDay: 2,
    });
    expect(group.event_count).toBe(3);
    expect(group.events.map((e) => e.time)).toEqual(['22:15', '13:40']);
  });

  it('ignores events outside the requested window and duplicate day keys', () => {
    const events = tehranised([
      '2026-08-02T03:30:00Z',
      '2026-09-02T03:30:00Z', // outside the window
    ]);
    const groups = groupEventsByDayKeys(
      events,
      ['2026-08-02', '2026-08-02', '2026-08-03'],
      { includeEmptyDays: true },
    );
    expect(groups.map((g) => g.day_key)).toEqual(['2026-08-03', '2026-08-02']);
  });

  it('counts events per local month for the export month picker', () => {
    const timestamps = [
      '2026-07-31T20:45:00Z', // 2026-08-01 00:15 in Tehran → August
      '2026-08-02T03:30:00Z',
      '2026-08-31T19:00:00Z',
      '2026-09-01T02:00:00Z',
    ];
    expect([...monthsFromEvents(timestamps, 'Asia/Tehran').entries()]).toEqual([
      ['2026-08', 3],
      ['2026-09', 1],
    ]);
    // Same instants, different subject → different buckets. That is the whole
    // reason the API takes a timezone instead of assuming UTC.
    expect([...monthsFromEvents(timestamps, 'UTC').entries()]).toEqual([
      ['2026-07', 1],
      ['2026-08', 2],
      ['2026-09', 1],
    ]);

    const infos = toMonthInfos(
      [
        { tab: 'medications', timestamps },
        { tab: 'symptoms', timestamps: ['2026-08-05T06:00:00Z'] },
      ],
      'Asia/Tehran',
    );
    // Newest month first, with per-tab counts so the picker can show "12 رویداد".
    expect(infos).toEqual([
      expect.objectContaining({
        month_key: '2026-09',
        event_count: 1,
        by_tab: { medications: 1 },
        has_data: true,
      }),
      expect.objectContaining({
        month_key: '2026-08',
        event_count: 4,
        by_tab: { medications: 3, symptoms: 1 },
        has_data: true,
      }),
    ]);
  });

  it('roundTo keeps float noise out of the payload', () => {
    expect(roundTo(0.1 + 0.2, 2)).toBe(0.3);
    expect(roundTo(71.6666, 1)).toBe(71.7);
    expect(roundTo(1.234, 2)).toBe(1.23);
    expect(roundTo(1.235, 2)).toBe(1.24);
    // Non-finite input is the dangerous case (empty-bucket averages), not the
    // tie-break.

    expect(roundTo(Number.NaN, 1)).toBe(0);
    expect(roundTo(undefined as unknown as number, 1)).toBe(0);
  });
});
