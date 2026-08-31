import { ResolvedRange } from './progress.types';
import { enumerateDayKeys } from './timezone.util';

/**
 * Day-key helpers shared by every Progress aggregation service.
 *
 * The enumeration itself lives in `timezone.util` (`enumerateDayKeys`) because
 * it must step the *subject's* calendar day by day — adding 86 400 000 ms to a
 * UTC timestamp loses or gains a day whenever the zone observes DST (Iran
 * abolished DST in 2022, but caregivers, exported ranges and future zones are
 * not all in Asia/Tehran). This module only pins the shared cap so list and
 * chart payloads can never be blown up by a pathological custom range.
 */
export const MAX_RANGE_DAYS = 400;

/** Every local day key of a resolved range, ascending. */
export function allDayKeys(range: ResolvedRange): string[] {
  return enumerateDayKeys(range.from_day_key, range.to_day_key, MAX_RANGE_DAYS);
}

/** Descending copy for the newest-first list view. */
export function allDayKeysDesc(range: ResolvedRange): string[] {
  return allDayKeys(range).slice().reverse();
}

/** Day keys between two bounds, ascending (chart card ranges, export windows). */
export function dayKeysBetween(fromDayKey: string, toDayKey: string): string[] {
  return enumerateDayKeys(fromDayKey, toDayKey, MAX_RANGE_DAYS);
}
