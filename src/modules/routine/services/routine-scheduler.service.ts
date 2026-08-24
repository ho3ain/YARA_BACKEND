import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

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
}
