import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';

@Injectable()
export class MeasurementCatalogService {
  constructor(
    @InjectRepository(MeasurementDefinition)
    private repo: Repository<MeasurementDefinition>,
  ) {}

  async listAll() {
    return this.repo.find({
      where: { is_active: true },
      order: { display_name: 'ASC' },
    });
  }

  async popular() {
    return this.repo.find({
      where: {
        is_active: true,
        is_popular: true,
      },
      order: { display_name: 'ASC' },
    });
  }

  async search(query: string) {
    const term = `%${query ?? ''}%`;
    return this.repo
      .createQueryBuilder('definition')
      .where('definition.is_active = :isActive', { isActive: true })
      .andWhere(
        `(
          definition.display_name ILIKE :term
          OR definition.slug ILIKE :term
          OR EXISTS (
            SELECT 1
            FROM unnest(
              COALESCE(definition.search_keywords, ARRAY[]::text[])
            ) AS keyword
            WHERE keyword ILIKE :term
          )
        )`,
        { term },
      )
      .orderBy('definition.display_name', 'ASC')
      .take(20)
      .getMany();
  }
}
