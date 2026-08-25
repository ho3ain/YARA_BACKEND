import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MedicalCondition } from '../../../entities/medication/medical-condition.entity';

@Injectable()
export class MedicalConditionService {
  constructor(
    @InjectRepository(MedicalCondition)
    private readonly conditionRepo: Repository<MedicalCondition>,
  ) {}

  async searchConditions(query: string, limit = 20) {
    const qb = this.conditionRepo.createQueryBuilder('c');
    if (query) {
      qb.where('c.name ILIKE :q', { q: `%${query}%` });
    }
    return qb.orderBy('c.name', 'ASC').take(limit).getMany();
  }
}
