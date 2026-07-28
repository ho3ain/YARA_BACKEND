import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ActivityTemplate } from '../../../entities/activity/activity-template.entity';

@Injectable()
export class ActivityTemplateService {
  constructor(
    @InjectRepository(ActivityTemplate)
    private repo: Repository<ActivityTemplate>,
  ) {}

  async listTemplates(search?: string) {
    const qb = this.repo.createQueryBuilder('t');

    if (search) {
      qb.where('t.name ILIKE :search', {
        search: `%${search}%`,
      });
    }

    return qb.orderBy('t.name', 'ASC').getMany();
  }
}
