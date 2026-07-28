import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Routine } from '../../../entities/routine/routine.entity';
import { Repository } from 'typeorm';

@Injectable()
export class ListRoutinesService {
  constructor(
    @InjectRepository(Routine)
    private repo: Repository<Routine>,
  ) {}

  async execute(ownerUserId: string) {
    return this.repo.find({
      where: { owner_user_id: ownerUserId },
      order: { created_at: 'DESC' },
    });
  }
}
