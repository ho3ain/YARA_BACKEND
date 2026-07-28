import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { Routine } from '../../../entities/routine/routine.entity';
import { RoutineStatus } from '../enums/routine-status.enum';
import { RoutineValidatorService } from './routine-validator.service';

@Injectable()
export class ActivateRoutineService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly validator: RoutineValidatorService,
  ) {}

  async execute(routineId: string) {
    return this.dataSource.transaction(async (manager) => {
      const routine = await manager
        .getRepository(Routine)
        .createQueryBuilder('routine')
        .leftJoinAndSelect('routine.blocks', 'block')
        .leftJoinAndSelect('block.items', 'item')
        .where('routine.id = :id', { id: routineId })
        .getOne();

      if (!routine) {
        throw new NotFoundException('Routine not found');
      }

      this.validator.validateBeforeActivation(routine);

      routine.status = RoutineStatus.ACTIVE;

      return manager.save(routine);
    });
  }
}
