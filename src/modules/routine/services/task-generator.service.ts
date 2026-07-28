import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RoutineTask } from '../../../entities/routine/routine-tasks.entity';
import { Repository } from 'typeorm';
import { RoutineSchedulerService } from './routine-scheduler.service';

@Injectable()
export class TaskGeneratorService {
  constructor(
    private scheduler: RoutineSchedulerService,
    @InjectRepository(RoutineTask)
    private taskRepo: Repository<RoutineTask>,
  ) {}

  async generateTodayTasks(ownerUserId: string) {
    const timeline = await this.scheduler.buildTodayTimeline(ownerUserId);

    const tasks = timeline.map((t) =>
      this.taskRepo.create({
        routine_id: t.routine_id,
        block_id: t.block_id,
        item_id: t.item_id,
        owner_user_id: ownerUserId,
        scheduled_at: t.scheduled_at,
        status: 'pending',
      }),
    );

    return this.taskRepo.save(tasks);
  }
}
