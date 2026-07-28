import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThan } from 'typeorm';
import { SymptomLogItem } from '../../../entities/symptom/symptomLogItem.entity';

@Injectable()
export class SymptomRiskService {
  constructor(
    @InjectRepository(SymptomLogItem)
    private readonly itemRepo: Repository<SymptomLogItem>,
  ) {}

  async detectHighSeverityRisk(
    profileId: string,
    symptomId: string,
  ): Promise<boolean> {
    const items = await this.itemRepo
      .createQueryBuilder('item')
      .leftJoin('item.log', 'log')
      .where('log.profile_id = :profileId', { profileId })
      .andWhere('item.symptom_id = :symptomId', { symptomId })
      .andWhere('item.severity >= :level', { level: 8 })
      .orderBy('log.logged_at', 'DESC')
      .limit(5)
      .getMany();

    return items.length >= 3;
  }
}
