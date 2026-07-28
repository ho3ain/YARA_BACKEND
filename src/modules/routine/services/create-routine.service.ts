import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Routine } from '../../../entities/routine/routine.entity';
import { CreateRoutineDto } from '../dto/create-routine.dto';
import { RoutineStatus } from '../enums/routine-status.enum';

@Injectable()
export class CreateRoutineService {
  constructor(
    @InjectRepository(Routine)
    private routineRepo: Repository<Routine>,
  ) {}

  async execute(ownerUserId: string, dto: CreateRoutineDto) {
    const routine = this.routineRepo.create({
      owner_user_id: ownerUserId,
      recipient_id: dto.recipient_id,
      title: dto.title,
      description: dto.description ?? null,
      start_date: dto.start_date ? new Date(dto.start_date) : null,
      end_date: dto.end_date ? new Date(dto.end_date) : null,
      timezone: dto.timezone ?? 'UTC',
      status: RoutineStatus.DRAFT,
    });

    return this.routineRepo.save(routine);
  }
}
