import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RoutineTask } from '../../../entities/routine/routine-tasks.entity';
import { Repository } from 'typeorm';

@Injectable()
export class RoutineMonitorService {
  constructor(
    @InjectRepository(RoutineTask)
    private repo: Repository<RoutineTask>,
  ) {}

  async detectMissedTasks() {
    const now = new Date();

    const tasks = await this.repo
      .createQueryBuilder()
      .update()
      .set({ status: 'missed' })
      .where('status = :status', { status: 'pending' })
      .andWhere('scheduled_at < :now', { now })
      .execute();

    return tasks;
  }
}
