import { DateTime } from 'luxon';

export class ReminderScheduleUtil {
  static calculateNextTrigger(
    schedule: any,
    timezone: string,
    from: Date = new Date(),
  ): Date {
    const now = DateTime.fromJSDate(from).setZone(timezone);

    if (schedule.type === 'daily') {
      let next = now.set({
        hour: schedule.hour,
        minute: schedule.minute || 0,
        second: 0,
      });

      if (next <= now) {
        next = next.plus({ days: 1 });
      }

      return next.toUTC().toJSDate();
    }

    if (schedule.type === 'interval') {
      const next = now.plus({
        minutes: schedule.minutes,
      });

      return next.toUTC().toJSDate();
    }

    if (schedule.type === 'weekly') {
      const next = now.plus({
        days: 7,
      });

      return next.toUTC().toJSDate();
    }

    throw new Error('Unsupported schedule');
  }
}
