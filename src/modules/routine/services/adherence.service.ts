import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RoutineTask } from '../../../entities/routine/routine-tasks.entity';
import { Repository } from 'typeorm';

@Injectable()
export class AdherenceService {
  constructor(
    @InjectRepository(RoutineTask)
    private repo: Repository<RoutineTask>,
  ) {}

  async calculateUserAdherence(userId: string) {
    const total = await this.repo.count({
      where: { owner_user_id: userId },
    });

    const completed = await this.repo.count({
      where: {
        owner_user_id: userId,
        status: 'completed',
      },
    });

    if (total === 0) return 0;

    return (completed / total) * 100;
  }
}
