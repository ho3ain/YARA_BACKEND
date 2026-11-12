import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between } from 'typeorm';

import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../../entities/symptom/symptomLogItem.entity';

@Injectable()
export class SymptomCorrelationService {
  constructor(
    @InjectRepository(SymptomLog)
    private readonly logRepo: Repository<SymptomLog>,

    @InjectRepository(SymptomLogItem)
    private readonly itemRepo: Repository<SymptomLogItem>,
  ) {}

  async correlateSymptoms(
    profileId: string,
    symptomA: string,
    symptomB: string,
    days = 14,
  ) {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - days);

    const logs = await this.logRepo.find({
      where: {
        profile_id: profileId,
        logged_at: Between(start, end),
      },
      relations: ['items'],
      order: { logged_at: 'ASC' },
    });

    const valuesA: number[] = [];
    const valuesB: number[] = [];

    logs.forEach((log) => {
      const a = log.items.find((i) => i.symptom_id === symptomA);
      const b = log.items.find((i) => i.symptom_id === symptomB);

      if (
        a?.severity !== null &&
        a?.severity !== undefined &&
        b?.severity !== null &&
        b?.severity !== undefined
      ) {
        valuesA.push(a.severity);
        valuesB.push(b.severity);
      }
    });

    if (valuesA.length < 5) {
      return {
        correlated: false,
        correlation: 0,
        strength: 'INSUFFICIENT_DATA',
        sampleSize: valuesA.length,
      };
    }

    const correlation = this.calculatePearson(valuesA, valuesB);

    return {
      correlated: Math.abs(correlation) > 0.4,
      correlation,
      strength: this.getCorrelationStrength(correlation),
      sampleSize: valuesA.length,
    };
  }

  private calculatePearson(x: number[], y: number[]) {
    const n = x.length;

    const avgX = x.reduce((a, b) => a + b) / n;
    const avgY = y.reduce((a, b) => a + b) / n;

    let numerator = 0;
    let denomX = 0;
    let denomY = 0;

    for (let i = 0; i < n; i++) {
      numerator += (x[i] - avgX) * (y[i] - avgY);
      denomX += Math.pow(x[i] - avgX, 2);
      denomY += Math.pow(y[i] - avgY, 2);
    }

    return numerator / Math.sqrt(denomX * denomY);
  }

  private getCorrelationStrength(value: number) {
    const abs = Math.abs(value);

    if (abs > 0.8) return 'VERY_STRONG';
    if (abs > 0.6) return 'STRONG';
    if (abs > 0.4) return 'MODERATE';
    if (abs > 0.2) return 'WEAK';
    return 'NONE';
  }
}
