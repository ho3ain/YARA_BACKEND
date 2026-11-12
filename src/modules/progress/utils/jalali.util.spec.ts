import {
  dayKeyToJalali,
  dayNumberToGregorian,
  formatDayKey,
  formatDayLabel,
  formatMonthLabel,
  gregorianToDayNumber,
  jalaliMonthLength,
  jalaliMonthWindow,
  jalaliToDayKey,
  jalaliToDayNumber,
  jalaliToGregorian,
  PERSIAN_WEEKDAYS,
  parseDayKey,
  weekdayIndexFromDayKey,
  isJalaliLeapYear,
} from './jalali.util';
import { dayKeysBetween, MAX_RANGE_DAYS } from './day-keys.util';

/**
 * Jalali calendar unit tests.
 *
 * The Progress screen labels every day group, every chart axis and every PDF
 * section with a Persian date, and the export month picker resolves a Jalali
 * month back to a gregorian window. Two oracles are used on purpose:
 *  - `Intl` with `ca: 'persian'` (the platform calendar ICU ships), and
 *  - day-number round-trips, because the app's own calendar layer
 *    (`src/utils/jalaali.ts`, a port of jalaali-js) must resolve a date the
 *    user picked to exactly the day the backend aggregates.
 */

const GREGORIAN_DAYS = 21_915; // 1970-01-01 .. 2029-12-31

describe('jalali ⇄ gregorian conversion', () => {
  it('agrees with the platform Persian calendar and round-trips, 60 years of days', () => {
    const formatter = new Intl.DateTimeFormat('en-US-u-ca-persian', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      timeZone: 'UTC',
    });
    const start = Date.UTC(1970, 0, 1);
    for (let k = 0; k < GREGORIAN_DAYS; k += 1) {
      const date = new Date(start + k * 86_400_000);
      const dayKey = formatDayKey({
        gy: date.getUTCFullYear(),
        gm: date.getUTCMonth() + 1,
        gd: date.getUTCDate(),
      });
      const jalali = dayKeyToJalali(dayKey);

      // A Jalali month window must resolve back to the same day, or the export
      // would aggregate a day off.
      expect(jalaliToDayKey(jalali)).toBe(dayKey);

      const parts = formatter.formatToParts(date);
      const num = (type: string) =>
        Number(parts.find((p) => p.type === type)?.value);
      expect([jalali.jy, jalali.jm, jalali.jd]).toEqual([
        num('year'),
        num('month'),
        num('day'),
      ]);
    }
  });

  it('pins the dates the dashboard and the report are built around', () => {
    expect(dayKeyToJalali('2026-08-31')).toEqual({ jy: 1405, jm: 6, jd: 9 });
    expect(dayKeyToJalali('2026-03-20')).toEqual({ jy: 1404, jm: 12, jd: 29 });
    expect(dayKeyToJalali('2026-03-21')).toEqual({ jy: 1405, jm: 1, jd: 1 });
    expect(jalaliToGregorian(1405, 1, 1)).toEqual({ gy: 2026, gm: 3, gd: 21 });
    // 1404 is a plain year: Esfand ends on the 29th, the day before Nowruz.
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(jalaliToGregorian(1404, 12, 29)).toEqual({
      gy: 2026,
      gm: 3,
      gd: 20,
    });
    // 1403 was a leap year, so its Esfand did have a 30th day.
    expect(jalaliToGregorian(1403, 12, 30)).toEqual({
      gy: 2025,
      gm: 3,
      gd: 20,
    });
    expect(jalaliToDayKey({ jy: 1403, jm: 1, jd: 1 })).toBe('2024-03-20');
    expect(() => jalaliToGregorian(1404, 12, 30)).not.toThrow();
  });

  it('keeps month lengths and puts the leap day in Esfand only', () => {
    for (let jm = 1; jm <= 6; jm += 1)
      expect(jalaliMonthLength(1405, jm)).toBe(31);
    for (let jm = 7; jm <= 11; jm += 1)
      expect(jalaliMonthLength(1405, jm)).toBe(30);
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(isJalaliLeapYear(1403)).toBe(true);
    expect(isJalaliLeapYear(1404)).toBe(false);

    // A year must contain exactly as many days as its month lengths sum to.
    for (const jy of [1400, 1403, 1404, 1405]) {
      const total = Array.from({ length: 12 }, (_, i) =>
        jalaliMonthLength(jy, i + 1),
      ).reduce((sum, length) => sum + length, 0);
      const expected =
        jalaliToDayNumber(jy + 1, 1, 1) - jalaliToDayNumber(jy, 1, 1);
      expect(total).toBe(expected);
    }
  });

  it('resolves a Jalali month to the gregorian window the export queries', () => {
    const mordad = jalaliMonthWindow(1405, 5);
    expect(mordad).toEqual({ from: '2026-07-23', to: '2026-08-22' });
    expect(dayKeysBetween(mordad.from, mordad.to)).toHaveLength(31);
    // Esfand of a leap year is 30 days, of a plain year 29.
    const esfand1403 = jalaliMonthWindow(1403, 12);
    const esfand1404 = jalaliMonthWindow(1404, 12);
    expect(dayKeysBetween(esfand1403.from, esfand1403.to)).toHaveLength(30);
    expect(dayKeysBetween(esfand1404.from, esfand1404.to)).toHaveLength(29);
  });

  it('labels days and months the way the UI renders them', () => {
    expect(PERSIAN_WEEKDAYS[0]).toBe('شنبه');
    expect(formatDayLabel('2026-08-31')).toBe('دوشنبه 1405/06/09');
    expect(formatMonthLabel('2026-08')).toBe('مرداد 1405');
    expect(formatMonthLabel('2026-03')).toBe('اسفند 1404');
  });

  it('indexes weekdays Saturday-first, timezone-independently', () => {
    expect(weekdayIndexFromDayKey('2026-08-29')).toBe(0); // Saturday
    expect(weekdayIndexFromDayKey('2026-08-30')).toBe(1);
    expect(weekdayIndexFromDayKey('2026-09-04')).toBe(6); // Friday
    expect(weekdayIndexFromDayKey('1970-01-01')).toBe(5); // Thursday
    // Invalid keys must not throw inside a renderer loop.
    expect(weekdayIndexFromDayKey('not-a-date')).toBe(0);
  });

  it('rejects malformed day keys loudly, and never via Date parsing', () => {
    expect(parseDayKey('2026-08-31')).toEqual({ gy: 2026, gm: 8, gd: 31 });
    expect(parseDayKey('2026-8-31')).toBeNull();
    expect(parseDayKey('2026-13-01')).toBeNull();
    expect(parseDayKey('2026-08-31T00:00:00Z')).toBeNull();
    expect(() => dayKeyToJalali('2026-08-31T00:00:00Z')).toThrow(TypeError);
  });

  it('day numbers are exact inverses across centuries', () => {
    for (const [gy, gm, gd] of [
      [1970, 1, 1],
      [2000, 2, 29],
      [2100, 3, 1],
      [2026, 12, 31],
    ] as const) {
      const dayNumber = gregorianToDayNumber(gy, gm, gd);
      expect(dayNumberToGregorian(dayNumber)).toEqual({ gy, gm, gd });
      expect(dayNumberToGregorian(dayNumber + 1).gd).not.toBe(undefined);
    }
  });

  it('enumerating a capped range protects payload size', () => {
    expect(dayKeysBetween('2000-01-01', '2030-01-01')).toHaveLength(
      MAX_RANGE_DAYS,
    );
    expect(dayKeysBetween('2026-08-05', '2026-08-01')).toEqual([]);
    expect(dayKeysBetween('junk', '2026-08-01')).toEqual([]);
  });
});
