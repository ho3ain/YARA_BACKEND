import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Routine } from '../../../entities/routine/routine.entity';
import { Repository } from 'typeorm';

@Injectable()
export class GetRoutineService {
  constructor(
    @InjectRepository(Routine)
    private repo: Repository<Routine>,
  ) {}

  async execute(id: string) {
    return this.repo.findOne({
      where: { id },
      relations: {
        blocks: true,
      },
    });
  }
}
