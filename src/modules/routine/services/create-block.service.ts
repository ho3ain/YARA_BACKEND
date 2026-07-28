import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RoutineBlock } from '../../../entities/routine/routine-block.entity';
import { Repository } from 'typeorm';
import { CreateBlockDto } from '../dto/create-block.dto';

@Injectable()
export class CreateBlockService {
  constructor(
    @InjectRepository(RoutineBlock)
    private blockRepo: Repository<RoutineBlock>,
  ) {}

  async execute(routineId: string, dto: CreateBlockDto) {
    const block = this.blockRepo.create({
      routine_id: routineId,
      title: dto.title,
      order_index: dto.order_index ?? 0,
    });

    return this.blockRepo.save(block);
  }
}
