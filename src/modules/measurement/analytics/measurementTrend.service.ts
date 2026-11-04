import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { MeasurementRecordComponent } from '../../../entities/measurement/measurement-record-component.entity';
import { RlsContextService } from '../../security/services/rls-context.service';

@Injectable()
export class MeasurementTrendService {
  constructor(
    @InjectRepository(MeasurementRecordComponent)
    private componentRepo: Repository<MeasurementRecordComponent>,

    private readonly rls: RlsContextService,
  ) {}

  async lastValues(recipientId: string, componentKey: string, limit = 30) {
    return this.rls.withActor((manager) =>
      manager
        .getRepository(MeasurementRecordComponent)
        .createQueryBuilder('c')
        .innerJoin(MeasurementRecord, 'r', 'r.id = c.measurement_record_id')
        .where('r.recipient_id = :recipientId', { recipientId })
        .andWhere('c.component_key = :componentKey', { componentKey })
        .orderBy('r.recorded_at', 'DESC')
        .limit(limit)
        .getMany(),
    );
  }

  async movingAverage(values: number[], window = 5): Promise<number[]> {
    const result: number[] = [];

    for (let i = 0; i < values.length; i++) {
      const start = Math.max(0, i - window + 1);

      const slice = values.slice(start, i + 1);

      const avg = slice.reduce((a, b) => a + b, 0) / slice.length;

      result.push(avg);
    }

    return result;
  }
}
