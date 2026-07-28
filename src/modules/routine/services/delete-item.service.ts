import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RoutineItem } from '../../../entities/routine/routine-item.entity';
import { Repository } from 'typeorm';

@Injectable()
export class DeleteItemService {
  constructor(
    @InjectRepository(RoutineItem)
    private repo: Repository<RoutineItem>,
  ) {}

  async execute(id: string) {
    await this.repo.delete(id);
    return { deleted: true };
  }
}
