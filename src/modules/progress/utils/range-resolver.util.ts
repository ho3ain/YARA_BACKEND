import { BadRequestException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { ProgressTimeRange } from '../enums/progress-time-range.enum';
import { ResolvedRange } from './progress.types';
import {
  enumerateDayKeys,
  rangeFromDayKeys,
  dayKeyMinusDays,
  todayDayKey,
} from './timezone.util';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

const RANGE_DAYS: Partial<Record<ProgressTimeRange, number>> = {
  [ProgressTimeRange.LAST_7_DAYS]: 7,
  [ProgressTimeRange.LAST_30_DAYS]: 30,
  [ProgressTimeRange.LAST_3_MONTHS]: 90,
  [ProgressTimeRange.LAST_6_MONTHS]: 180,
  [ProgressTimeRange.LAST_12_MONTHS]: 365,
};

function finalize(
  fromDayKey: string,
  toDayKey: string,
  timezone: string,
  range: string,
  monthKey?: string,
): ResolvedRange {
  const bounds = rangeFromDayKeys(fromDayKey, toDayKey, timezone);
  return {
    from: bounds.from,
    to: bounds.to,
    from_day_key: fromDayKey,
    to_day_key: toDayKey,
    days: enumerateDayKeys(fromDayKey, toDayKey).length,
    range,
    ...(monthKey ? { month_key: monthKey } : {}),
  };
}

/** Last local day key of a Gregorian month (calendar arithmetic, not ms math). */
export function monthEndDayKey(monthKey: string): string {
  const start = DateTime.fromISO(`${monthKey}-01`, { zone: 'utc' });
  if (!start.isValid) {
    throw new BadRequestException('`month` must be a valid YYYY-MM key');
  }
  return start.endOf('month').toISODate();
}

/**
 * Resolve the requested window into UTC bounds + local day keys.
 *
 * Every relative range is anchored to *today in the subject timezone*, so a
 * patient in Asia/Tehran gets a "last 7 days" window that is neither shifted
 * by the server clock (UTC) nor clipped by daylight-saving arithmetic.
 */
export function resolveRange(input: {
  range?: ProgressTimeRange | string;
  month?: string;
  from?: string;
  to?: string;
  timezone: string;
  /** Hard ceiling for a custom window (protects chart + PDF payload size). */
  maxDays?: number;
}): ResolvedRange {
  const { timezone } = input;
  const range = (input.range ??
    ProgressTimeRange.LAST_30_DAYS) as ProgressTimeRange;

  if (range === ProgressTimeRange.MONTH) {
    if (!input.month || !MONTH_RE.test(input.month)) {
      throw new BadRequestException(
        '`month` (YYYY-MM) is required for range=month',
      );
    }
    return finalize(
      `${input.month}-01`,
      monthEndDayKey(input.month),
      timezone,
      range,
      input.month,
    );
  }

  if (range === ProgressTimeRange.CUSTOM) {
    if (!input.from || !input.to) {
      throw new BadRequestException(
        '`from` and `to` are required for range=custom',
      );
    }
    if (!DAY_RE.test(input.from) || !DAY_RE.test(input.to)) {
      throw new BadRequestException('`from`/`to` must be YYYY-MM-DD');
    }
    const maxDays = input.maxDays ?? 400;
    const days = enumerateDayKeys(input.from, input.to, maxDays + 1);
    if (days.length === 0) {
      throw new BadRequestException('`to` must not be earlier than `from`');
    }
    if (days.length > maxDays) {
      throw new BadRequestException(
        `custom range is limited to ${maxDays} days`,
      );
    }
    return finalize(input.from, input.to, timezone, range);
  }

  const days = RANGE_DAYS[range];
  if (!days) {
    throw new BadRequestException(`Unsupported range: ${String(range)}`);
  }
  return finalize(
    dayKeyMinusDays(days, timezone),
    todayDayKey(timezone),
    timezone,
    range,
  );
}

/** True when `monthKey` is not in the future relative to the subject. */
export function isPastOrCurrentMonth(
  monthKey: string,
  timezone: string,
): boolean {
  return monthKey <= todayDayKey(timezone).slice(0, 7);
}
