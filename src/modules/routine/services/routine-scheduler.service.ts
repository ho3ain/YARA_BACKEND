import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { DateTime } from 'luxon';

import { Routine } from '../../../entities/routine/routine.entity';
import { RoutineStatus } from '../enums/routine-status.enum';
import { ScheduleResolverService } from './schedule-resolver.service';
import { TimelineBuilderService } from './timeline-builder.service';

/**
 * RoutineSchedulerService.
 *
 * This service computes the timeline of RoutineItems that should
 * occur today for an actor. It does NOT generate Reminder
 * occurrences directly — that is delegated to the canonical
 * Reminder Core via ReminderSyncService when a RoutineItem is
 * created/updated. This method is read-only and is safe to call
 * from a controller.
 */
@Injectable()
export class RoutineSchedulerService {
  constructor(
    @InjectRepository(Routine)
    private readonly routineRepo: Repository<Routine>,
    private readonly resolver: ScheduleResolverService,
    private readonly timelineBuilder: TimelineBuilderService,
  ) {}

  async buildTodayTimeline(ownerUserId: string) {
    const today = new Date();

    const routines = await this.routineRepo
      .createQueryBuilder('routine')
      .leftJoinAndSelect('routine.blocks', 'block')
      .leftJoinAndSelect('block.items', 'item')
      .where('routine.owner_user_id = :ownerUserId', { ownerUserId })
      .andWhere('routine.status = :status', {
        status: RoutineStatus.ACTIVE,
      })
      .getMany();

    const resolvedItems: Array<{
      routine_id: string;
      block_id: string;
      item_id: string;
      item_type: string;
      reference_id: string | null;
      scheduled_at: Date;
      instructions: string | null;
    }> = [];

    for (const routine of routines) {
      // A routine registered to start on a future calendar day must not
      // contribute items to today's timeline; likewise, its end day is
      // inclusive and no item is emitted after it.
      if (!this.isRoutineActiveOnLocalDay(routine, today)) continue;

      for (const block of routine.blocks ?? []) {
        const items = (block as any).items ?? [];

        for (const item of items) {
          const times = this.resolver.resolve(
            item.schedule_type,
            item.schedule_config,
            today,
          );

          for (const time of times) {
            resolvedItems.push({
              routine_id: routine.id,
              block_id: block.id,
              item_id: item.id,
              item_type: item.item_type,
              reference_id: item.reference_id ?? null,
              scheduled_at: time,
              instructions: item.instructions ?? null,
            });
          }
        }
      }
    }

    return this.timelineBuilder.build(resolvedItems);
  }

  private isRoutineActiveOnLocalDay(routine: Routine, instant: Date): boolean {
    const zone = routine.timezone || 'UTC';
    const localDay = DateTime.fromJSDate(instant).setZone(zone);
    const todayKey = localDay.isValid
      ? localDay.toISODate()
      : DateTime.fromJSDate(instant, { zone: 'UTC' }).toISODate();
    if (!todayKey) return true;

    const startKey = this.routineBoundDateKey(routine.start_date, zone);
    if (startKey && startKey > todayKey) return false;

    const endKey = this.routineBoundDateKey(routine.end_date, zone);
    if (endKey && endKey < todayKey) return false;

    return true;
  }

  /**
   * Routine DTOs document start/end as calendar dates, but they are stored
   * in timestamptz columns. A UTC-midnight value therefore represents that
   * UTC calendar date; any other timestamp is interpreted on the routine's
   * own local calendar. This avoids moving a date-only bound one day early
   * in negative-offset routine timezones.
   */
  private routineBoundDateKey(
    value: Date | string | null | undefined,
    zone: string,
  ): string | null {
    if (!value) return null;

    if (typeof value === 'string') {
      const dateOnly = /^(\d{4}-\d{2}-\d{2})(?:T.*)?$/.exec(value.trim());
      if (dateOnly && !value.includes('T')) return dateOnly[1];
      const parsed = DateTime.fromISO(value).setZone(zone);
      return parsed.isValid ? parsed.toISODate() : null;
    }

    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;

    const isUtcMidnight =
      date.getUTCHours() === 0 &&
      date.getUTCMinutes() === 0 &&
      date.getUTCSeconds() === 0 &&
      date.getUTCMilliseconds() === 0;
    if (isUtcMidnight) {
      return DateTime.fromJSDate(date, { zone: 'UTC' }).toISODate();
    }

    const local = DateTime.fromJSDate(date).setZone(zone);
    return local.isValid ? local.toISODate() : null;
  }
}
