import { DateTime } from 'luxon';
import {
  ReminderIntervalUnit,
  ReminderScheduleConfig,
  ReminderScheduleType,
  normalizeReminderSchedule,
  normalizeSpecificDays,
} from '../contracts/reminder-schedule.contract';

function applyTime(day: DateTime, time: string): DateTime {
  const [hour, minute = '0', second = '0'] = time.split(':');
  return day.set({
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
    millisecond: 0,
  });
}

export class ReminderScheduleUtil {
  static normalize(
    schedule: Record<string, unknown>,
    now = new Date(),
  ): ReminderScheduleConfig {
    return normalizeReminderSchedule(schedule, now);
  }

  static calculateNextTrigger(
    scheduleInput: ReminderScheduleConfig | Record<string, unknown>,
    timezone: string,
    from: Date = new Date(),
  ): Date | null {
    const schedule = normalizeReminderSchedule(
      scheduleInput as Record<string, unknown>,
      from,
    );
    const end = DateTime.fromJSDate(from)
      .setZone(timezone)
      .plus({ years: 5 })
      .toJSDate();
    return this.generateOccurrences(schedule, timezone, from, end)[0] ?? null;
  }

  static generateOccurrences(
    scheduleInput: ReminderScheduleConfig | Record<string, unknown>,
    timezone: string,
    from: Date,
    to: Date,
  ): Date[] {
    const schedule = normalizeReminderSchedule(
      scheduleInput as Record<string, unknown>,
      from,
    );
    if (schedule.type === ReminderScheduleType.AS_NEEDED) return [];

    const rangeFrom = DateTime.fromJSDate(from).setZone(timezone);
    const rangeTo = DateTime.fromJSDate(to).setZone(timezone);
    const start = DateTime.fromISO(schedule.start_at ?? from.toISOString(), {
      zone: timezone,
    });
    const end = schedule.end_at
      ? DateTime.fromISO(schedule.end_at, { zone: timezone })
      : rangeTo;
    const effectiveFrom =
      rangeFrom.toMillis() > start.toMillis() ? rangeFrom : start;
    const effectiveTo = rangeTo.toMillis() < end.toMillis() ? rangeTo : end;
    if (effectiveFrom > effectiveTo) return [];

    if (schedule.type === ReminderScheduleType.ONE_TIME) {
      const at = DateTime.fromISO(schedule.at as string, { zone: timezone });
      return at >= effectiveFrom && at <= effectiveTo
        ? [at.toUTC().toJSDate()]
        : [];
    }

    if (schedule.type === ReminderScheduleType.INTERVAL) {
      const count = schedule.interval_count as number;
      const unit = schedule.interval_unit as ReminderIntervalUnit;
      const results: Date[] = [];

      // Measurement day intervals may specify several local wall-clock times.
      // Anchor by calendar day, preserving DST behavior and the legacy
      // single-instant interval when interval_times is absent.
      if (unit === ReminderIntervalUnit.DAY && schedule.interval_times) {
        const anchorDay = start.startOf('day');
        const elapsedDays = Math.max(
          0,
          Math.floor(effectiveFrom.startOf('day').diff(anchorDay, 'days').days),
        );
        let index = Math.max(0, Math.floor(elapsedDays / count));
        for (let iteration = 0; iteration < 100_000; iteration++, index++) {
          const day = anchorDay.plus({ days: count * index });
          if (day > effectiveTo) break;
          for (const time of schedule.interval_times) {
            const occurrence = applyTime(day, time);
            if (occurrence >= effectiveFrom && occurrence <= effectiveTo)
              results.push(occurrence.toUTC().toJSDate());
          }
        }
        return results.sort((a, b) => a.getTime() - b.getTime());
      }

      // Every candidate is calculated from the original anchor, never by
      // repeatedly adding to the previous (possibly month-end-clamped)
      // candidate. Monthly policy is therefore deterministic: keep the
      // anchor day-of-month, clamp only in a shorter month, then restore
      // the anchor day in the next month (Jan 31 -> Feb 28 -> Mar 31).
      // Fixed-duration intervals can jump near the requested window without
      // walking years of history. Keep the original anchor for every step.
      const fixedUnitMs =
        unit === ReminderIntervalUnit.MINUTE
          ? 60_000
          : unit === ReminderIntervalUnit.HOUR
            ? 3_600_000
            : null;
      const firstStep =
        fixedUnitMs === null
          ? 0
          : Math.max(
              0,
              Math.floor(
                (effectiveFrom.toMillis() - start.toMillis()) /
                  (count * fixedUnitMs),
              ),
            );
      for (let iteration = 0; iteration < 100_000; iteration++) {
        const amount = count * (firstStep + iteration);
        const cursor =
          unit === ReminderIntervalUnit.MINUTE
            ? start.plus({ minutes: amount })
            : unit === ReminderIntervalUnit.HOUR
              ? start.plus({ hours: amount })
              : unit === ReminderIntervalUnit.DAY
                ? start.plus({ days: amount })
                : start.plus({ months: amount });
        if (cursor > effectiveTo) break;
        if (cursor >= effectiveFrom) results.push(cursor.toUTC().toJSDate());
      }
      return results;
    }

    const times = schedule.times ?? [];
    const weekendTimes = schedule.weekend_times ?? [];
    const weekendWeekdays = new Set(
      (normalizeSpecificDays(schedule.weekend_days) ?? []).map(Number),
    );
    const allowedWeekdays = new Set(
      (normalizeSpecificDays(schedule.specific_days) ?? []).map(Number),
    );
    const results: Date[] = [];
    let day = effectiveFrom.startOf('day');
    const cycleStart = start.startOf('day');
    while (day <= effectiveTo) {
      let active = true;
      if (schedule.type === ReminderScheduleType.SPECIFIC_DAYS) {
        active = allowedWeekdays.has(day.weekday);
      }
      if (schedule.type === ReminderScheduleType.CYCLIC) {
        const on = schedule.cycle_on_days as number;
        const off = schedule.cycle_off_days as number;
        const length = on + off;
        const elapsed = Math.floor(day.diff(cycleStart, 'days').days);
        active = ((elapsed % length) + length) % length < on;
      }
      if (active) {
        const dayTimes =
          weekendTimes.length && weekendWeekdays.has(day.weekday)
            ? weekendTimes
            : times;
        for (const time of dayTimes) {
          const occurrence = applyTime(day, time);
          if (occurrence >= effectiveFrom && occurrence <= effectiveTo) {
            results.push(occurrence.toUTC().toJSDate());
          }
        }
      }
      day = day.plus({ days: 1 });
    }
    return results.sort((a, b) => a.getTime() - b.getTime());
  }
}
