import { Injectable } from '@nestjs/common';
import { ScheduleType } from '../enums/schedule-type.enum';

@Injectable()
export class ScheduleResolverService {
  resolve(
    scheduleType: ScheduleType,
    scheduleConfig: any,
    baseDate: Date,
  ): Date[] {
    switch (scheduleType) {
      case ScheduleType.FIXED_TIME:
        return this.resolveFixed(scheduleConfig, baseDate);

      case ScheduleType.INTERVAL:
        return this.resolveInterval(scheduleConfig, baseDate);

      case ScheduleType.RELATIVE:
        return this.resolveRelative(scheduleConfig, baseDate);

      default:
        return [];
    }
  }

  private resolveFixed(config: any, baseDate: Date): Date[] {
    const [hour, minute] = config.time.split(':');

    const date = new Date(baseDate);
    date.setHours(Number(hour));
    date.setMinutes(Number(minute));
    date.setSeconds(0);

    return [date];
  }

  private resolveInterval(config: any, baseDate: Date): Date[] {
    const everyHours = config.every_hours ?? 6;

    const results: Date[] = [];

    for (let i = 0; i < 24; i += everyHours) {
      const date = new Date(baseDate);
      date.setHours(i);
      date.setMinutes(0);
      results.push(date);
    }

    return results;
  }

  private resolveRelative(config: any, baseDate: Date): Date[] {
    // در فاز بعد می‌تواند به event engine وصل شود
    // فعلاً ساده‌سازی

    const offset = config.offset_minutes ?? 0;

    const date = new Date(baseDate);
    date.setHours(12);
    date.setMinutes(0 + offset);

    return [date];
  }
}
