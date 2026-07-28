import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between } from 'typeorm';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../../entities/symptom/symptomLogItem.entity';

@Injectable()
export class SymptomAggregationService {
  constructor(
    @InjectRepository(SymptomLog)
    private readonly logRepo: Repository<SymptomLog>,

    @InjectRepository(SymptomLogItem)
    private readonly logItemRepo: Repository<SymptomLogItem>,
  ) {}

  async getSymptomAverage(
    profileId: string,
    symptomId: string,
    start: Date,
    end: Date,
  ) {
    const items = await this.logItemRepo
      .createQueryBuilder('item')
      .leftJoin('item.log', 'log')
      .where('log.profile_id = :profileId', { profileId })
      .andWhere('item.symptom_id = :symptomId', { symptomId })
      .andWhere('log.logged_at BETWEEN :start AND :end', {
        start,
        end,
      })
      .getMany();

    if (!items.length) return 0;

    const sum = items.reduce((acc, i) => acc + i.severity, 0);
    return sum / items.length;
  }

  async getWeeklyAggregation(profileId: string) {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 7);

    return this.logRepo.find({
      where: {
        profile_id: profileId,
        logged_at: Between(start, end),
      },
      relations: ['items'],
    });
  }
}
