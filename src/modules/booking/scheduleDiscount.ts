import { DateTime } from 'luxon';

export interface ScheduleDiscountRuleLike {
  discount_type?: unknown;
  value_bps?: unknown;
  amount_minor?: unknown;
  days_of_week?: unknown;
  start_time?: unknown;
  end_time?: unknown;
  starts_at?: unknown;
  ends_at?: unknown;
}

/**
 * PostgreSQL has used both a simple-array text column and an integer array for
 * this field during the booking rollout. Raw SQL drivers return those as
 * `"6,0"` and `[6, 0]` respectively. Accept both representations, but never
 * treat a malformed non-empty value as "all days".
 *
 * `[]` means no weekday restriction; `null` means invalid input and must fail
 * closed in the matcher.
 */
export function parseScheduleDiscountWeekdays(value: unknown): number[] | null {
  if (value === null || value === undefined || value === '') return [];

  let candidates: unknown[];
  if (Array.isArray(value)) {
    candidates = value;
  } else if (typeof value === 'number') {
    candidates = [value];
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return [];

    if (text.startsWith('[') && text.endsWith(']')) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (!Array.isArray(parsed)) return null;
        candidates = parsed;
      } catch {
        return null;
      }
    } else {
      // TypeORM simple-array uses "6,0"; a raw PostgreSQL array cast can be
      // "{6,0}". Both are accepted for old rows during the migration.
      const withoutBraces = text.startsWith('{') && text.endsWith('}')
        ? text.slice(1, -1).trim()
        : text;
      if (!withoutBraces) return [];
      candidates = withoutBraces.split(',').map((day) => day.trim());
    }
  } else {
    return null;
  }

  if (candidates.length === 0) return [];
  const days = candidates.map((candidate) => {
    if (typeof candidate === 'string' && !/^\d+$/.test(candidate.trim())) {
      return Number.NaN;
    }
    return Number(candidate);
  });
  if (
    days.some(
      (day) => !Number.isInteger(day) || day < 0 || day > 6,
    )
  ) {
    return null;
  }
  return [...new Set(days)];
}

function ruleBound(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    const date = value instanceof Date ? value : new Date(value as string);
    const milliseconds = date.getTime();
    return Number.isFinite(milliseconds) ? milliseconds : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

/** Return minutes after midnight, null for no bound, or false for invalid input. */
function ruleTime(value: unknown): number | null | false {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return false;
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(value.trim());
  if (!match) return false;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * A rule is evaluated at the appointment instant, not at the time the catalog
 * happens to be read. Weekday and wall-clock fields use the provider timezone;
 * validity bounds remain absolute timestamptz values.
 */
export function scheduleDiscountRuleMatches(
  rule: ScheduleDiscountRuleLike,
  slotStartsAt: Date | string,
  providerTimezone: string,
): boolean {
  let slotDate: Date;
  try {
    slotDate = slotStartsAt instanceof Date
      ? slotStartsAt
      : new Date(slotStartsAt);
  } catch {
    return false;
  }
  const slotMilliseconds = slotDate.getTime();
  if (!Number.isFinite(slotMilliseconds)) return false;

  const startsAt = ruleBound(rule.starts_at);
  if (startsAt !== null && (!Number.isFinite(startsAt) || slotMilliseconds < startsAt)) {
    return false;
  }
  const endsAt = ruleBound(rule.ends_at);
  if (endsAt !== null && (!Number.isFinite(endsAt) || slotMilliseconds > endsAt)) {
    return false;
  }

  const weekdays = parseScheduleDiscountWeekdays(rule.days_of_week);
  if (weekdays === null) return false;

  const localSlot = DateTime.fromJSDate(slotDate, { zone: providerTimezone });
  if (!localSlot.isValid) return false;
  const weekday = localSlot.weekday % 7; // Luxon Sunday=7; rule Sunday=0.
  if (weekdays.length > 0 && !weekdays.includes(weekday)) return false;

  const startTime = ruleTime(rule.start_time);
  const endTime = ruleTime(rule.end_time);
  if (startTime === false || endTime === false) return false;
  const localMinutes = localSlot.hour * 60 + localSlot.minute;
  if (startTime !== null && localMinutes < startTime) return false;
  if (endTime !== null && localMinutes > endTime) return false;
  return true;
}

/**
 * Calculate a discount from persisted rule values. Invalid/negative/NaN values
 * return null so callers can skip the rule instead of corrupting the price.
 */
export function scheduleDiscountAmountMinor(
  rule: ScheduleDiscountRuleLike,
  baseAmountMinor: number,
): number | null {
  if (!Number.isSafeInteger(baseAmountMinor) || baseAmountMinor < 0) return null;
  const type = String(rule.discount_type ?? 'PERCENTAGE').toUpperCase();
  if (type === 'PERCENTAGE') {
    const bps = Number(rule.value_bps);
    if (!Number.isInteger(bps) || bps < 0 || bps > 10000) return null;
    return Math.floor((baseAmountMinor * bps) / 10000);
  }
  if (type === 'FIXED_AMOUNT') {
    const amount = Number(rule.amount_minor);
    if (!Number.isSafeInteger(amount) || amount < 0) return null;
    return Math.min(baseAmountMinor, amount);
  }
  return null;
}
