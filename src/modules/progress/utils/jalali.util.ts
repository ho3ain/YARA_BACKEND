/**
 * Jalali (Persian civil calendar) helpers for the Progress read model.
 *
 * Why this lives in the backend:
 *  - the dashboard groups events by *subject-local* day and labels those days
 *    in the Jalali calendar, and the PDF export must print the same labels;
 *  - a `YYYY-MM-DD` key must never be rendered through `new Date(...)`,
 *    because it is parsed as UTC midnight and the label shifts for subjects
 *    east of Greenwich.
 *
 * The arithmetic below is a verbatim port of `jalaali-js` — the same algorithm
 * the patient app already runs in `src/utils/jalaali.ts`. Keeping both sides on
 * one algorithm is the point: a date the user picked with the app's Jalali
 * calendar must resolve to exactly the day the backend aggregates and prints.
 * All math is integer; no `Date`, no timezone, no floating point.
 */

export interface JalaliDate {
  jy: number;
  jm: number;
  jd: number;
}

export interface GregorianDate {
  gy: number;
  gm: number;
  gd: number;
}

export const JALALI_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

/** Index 0 = Saturday (the Iranian week start). */
export const PERSIAN_WEEKDAYS = [
  'شنبه',
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
];

const LEAP_YEAR_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192,
  2262, 2324, 2394, 2456, 3178,
];

/** Truncating division, matching jalaali-js' `~~(a / b)` semantics. */
function div(a: number, b: number): number {
  return ~~(a / b);
}

function mod(a: number, b: number): number {
  return a - ~~(a / b) * b;
}

/** Leap structure of a Jalali year: its Gregorian year and Nowruz day. */
export function jalCal(jy: number): {
  leap: number;
  gy: number;
  march: number;
} {
  const bl = LEAP_YEAR_BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = LEAP_YEAR_BREAKS[0];
  let jm = 0;
  let jump = 0;

  for (let i = 1; i < bl; i += 1) {
    jm = LEAP_YEAR_BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;

  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;

  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;

  return { leap, gy, march };
}

/** Gregorian date → day number (jalaali-js `g2d`). */
export function gregorianToDayNumber(
  gy: number,
  gm: number,
  gd: number,
): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

/** Day number → Gregorian date (jalaali-js `d2g`). */
export function dayNumberToGregorian(jdn: number): GregorianDate {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

/** Jalali date → day number, same epoch as {@link gregorianToDayNumber}. */
export function jalaliToDayNumber(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return (
    gregorianToDayNumber(r.gy, 3, r.march) +
    (jm - 1) * 31 -
    div(jm, 7) * (jm - 7) +
    jd -
    1
  );
}

/** Day number → Jalali date. */
export function dayNumberToJalali(jdn: number): JalaliDate {
  const gy = dayNumberToGregorian(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = gregorianToDayNumber(gy, 3, r.march);
  let jd = 0;
  let jm = 0;
  let k = jdn - jdn1f;

  if (k >= 0) {
    if (k <= 185) {
      return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }

  jm = 7 + div(k, 30);
  jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

export function gregorianToJalali(
  gy: number,
  gm: number,
  gd: number,
): JalaliDate {
  return dayNumberToJalali(gregorianToDayNumber(gy, gm, gd));
}

export function jalaliToGregorian(
  jy: number,
  jm: number,
  jd: number,
): GregorianDate {
  return dayNumberToGregorian(jalaliToDayNumber(jy, jm, jd));
}

/** True when `jy` is a Jalali leap year (Esfand gets a 30th day). */
export function isJalaliLeapYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

/** Alias kept for readability at call sites. */
export const isLeapJalaliYear = isJalaliLeapYear;

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

/** "1405-05-15" → Jalali, parsed digit-wise (never via `new Date`). */
export function dayKeyToJalali(dayKey: string): JalaliDate {
  const parsed = parseDayKey(dayKey);
  if (!parsed) {
    throw new TypeError(`dayKey must be YYYY-MM-DD, got "${dayKey}"`);
  }
  return gregorianToJalali(parsed.gy, parsed.gm, parsed.gd);
}

/** Inverse of {@link dayKeyToJalali}. */
export function jalaliToDayKey(jalali: JalaliDate): string {
  return formatDayKey(jalaliToGregorian(jalali.jy, jalali.jm, jalali.jd));
}

export function formatDayKey(date: GregorianDate): string {
  return [
    String(date.gy).padStart(4, '0'),
    String(date.gm).padStart(2, '0'),
    String(date.gd).padStart(2, '0'),
  ].join('-');
}

/** "شنبه 1405/05/15" — the label a day group is rendered under. */
export function formatDayLabel(dayKey: string): string {
  const jalali = dayKeyToJalali(dayKey);
  return [
    PERSIAN_WEEKDAYS[weekdayIndexFromDayKey(dayKey)],
    `${jalali.jy}/${String(jalali.jm).padStart(2, '0')}/${String(jalali.jd).padStart(2, '0')}`,
  ].join(' ');
}

/** "مرداد 1405" — month picker + PDF header label. */
export function formatMonthLabel(monthKey: string): string {
  const jalali = dayKeyToJalali(`${monthKey}-01`);
  return `${JALALI_MONTH_NAMES[jalali.jm - 1]} ${jalali.jy}`;
}

/** Gregorian day-key window of a Jalali month (client picks by Jalali). */
export function jalaliMonthWindow(
  jy: number,
  jm: number,
): { from: string; to: string } {
  return {
    from: jalaliToDayKey({ jy, jm, jd: 1 }),
    to: jalaliToDayKey({ jy, jm, jd: jalaliMonthLength(jy, jm) }),
  };
}

/**
 * Weekday index for a Gregorian day key: Saturday = 0 ... Friday = 6.
 *
 * `Date.UTC` on integer components is used deliberately: the day of week of a
 * calendar date is timezone-independent, and this keeps it that way.
 */
export function weekdayIndexFromDayKey(dayKey: string): number {
  const parsed = parseDayKey(dayKey);
  if (!parsed) return 0;
  const ms = Date.UTC(parsed.gy, parsed.gm - 1, parsed.gd);
  if (Number.isNaN(ms)) return 0;
  return (new Date(ms).getUTCDay() + 1) % 7;
}

export function parseDayKey(
  dayKey: string,
): { gy: number; gm: number; gd: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey ?? '');
  if (!match) return null;
  const gy = Number(match[1]);
  const gm = Number(match[2]);
  const gd = Number(match[3]);
  if (gm < 1 || gm > 12 || gd < 1 || gd > 31) return null;
  return { gy, gm, gd };
}
