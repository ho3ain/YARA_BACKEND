import { DateTime } from 'luxon';
import {
  ReminderIntervalUnit,
  ReminderScheduleConfig,
  ReminderScheduleType,
  normalizeReminderSchedule,
} from '../contracts/reminder-schedule.contract';

const weekdays: Record<string, number> = {
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
  sun: 7,
};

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
      let cursor = start;
      const count = schedule.interval_count as number;
      const unit = schedule.interval_unit as ReminderIntervalUnit;
      const results: Date[] = [];
      let iterations = 0;
      while (cursor <= effectiveTo && iterations < 100_000) {
        if (cursor >= effectiveFrom) results.push(cursor.toUTC().toJSDate());
        cursor =
          unit === ReminderIntervalUnit.MINUTE
            ? cursor.plus({ minutes: count })
            : unit === ReminderIntervalUnit.HOUR
              ? cursor.plus({ hours: count })
              : unit === ReminderIntervalUnit.DAY
                ? cursor.plus({ days: count })
                : cursor.plus({ months: count });
        iterations++;
      }
      return results;
    }

    const times = schedule.times ?? [];
    const allowedWeekdays = new Set(
      (schedule.specific_days ?? [])
        .map((day) => {
          const numeric = Number(day);
          return Number.isInteger(numeric) && numeric >= 1 && numeric <= 7
            ? numeric
            : weekdays[day.slice(0, 3).toLowerCase()];
        })
        .filter((day): day is number => day !== undefined),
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
        for (const time of times) {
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
