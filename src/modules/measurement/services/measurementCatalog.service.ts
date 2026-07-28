import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike } from 'typeorm';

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
    return this.repo.find({
      where: [
        { display_name: ILike(`%${query}%`) },
        { slug: ILike(`%${query}%`) },
      ],
      take: 20,
    });
  }
}
