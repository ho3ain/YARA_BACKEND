import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RoutineTask } from '../../../entities/routine/routine-tasks.entity';

@Injectable()
export class CompleteTaskService {
  constructor(
    @InjectRepository(RoutineTask)
    private readonly repo: Repository<RoutineTask>,
  ) {}

  async execute(taskId: string) {
    const task = await this.repo.findOne({
      where: { id: taskId },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    task.status = 'completed';
    task.completed_at = new Date();

    return this.repo.save(task);
  }
}
