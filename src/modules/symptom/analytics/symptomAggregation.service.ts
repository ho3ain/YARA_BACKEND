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

    const severities = items
      .map((item) => item.severity)
      .filter((severity): severity is number => severity !== null);
    if (!severities.length) return null;

    const sum = severities.reduce((acc, severity) => acc + severity, 0);
    return sum / severities.length;
  }

  async getAggregationByDateRange(patientId: string, start: Date, end: Date) {
    return this.logRepo.find({
      where: {
        patient_id: patientId,
        logged_at: Between(start, end),
      },
      relations: ['items', 'items.symptom'],
      order: { logged_at: 'ASC' },
    });
  }
}
