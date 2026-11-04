import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { MeasurementRecordComponent } from '../../../entities/measurement/measurement-record-component.entity';
import { RlsContextService } from '../../security/services/rls-context.service';

@Injectable()
export class MeasurementAnalyticsService {
  constructor(
    @InjectRepository(MeasurementRecord)
    private recordRepo: Repository<MeasurementRecord>,

    @InjectRepository(MeasurementRecordComponent)
    private componentRepo: Repository<MeasurementRecordComponent>,

    private readonly rls: RlsContextService,
  ) {}

  /* ==============================
     Basic Aggregations
  ============================== */

  async average(patientId: string, componentKey: string, from: Date, to: Date) {
    const row = await this.rls.withActor((manager) =>
      manager
        .getRepository(MeasurementRecordComponent)
        .createQueryBuilder('c')
        .innerJoin(MeasurementRecord, 'r', 'r.id = c.measurement_record_id')
        .where('r.patient_id = :patientId', { patientId })
        .andWhere('c.component_key = :componentKey', { componentKey })
        .andWhere('r.recorded_at BETWEEN :from AND :to', { from, to })
        .select('AVG(c.normalized_value)', 'avg')
        .getRawOne<{ avg: string | null }>(),
    );

    return row?.avg !== null && row?.avg !== undefined ? Number(row.avg) : null;
  }

  async minMax(patientId: string, componentKey: string, from: Date, to: Date) {
    const row = await this.rls.withActor((manager) =>
      manager
        .getRepository(MeasurementRecordComponent)
        .createQueryBuilder('c')
        .innerJoin(MeasurementRecord, 'r', 'r.id = c.measurement_record_id')
        .where('r.patient_id = :patientId', { patientId })
        .andWhere('c.component_key = :componentKey', { componentKey })
        .andWhere('r.recorded_at BETWEEN :from AND :to', { from, to })
        .select('MIN(c.normalized_value)', 'min')
        .addSelect('MAX(c.normalized_value)', 'max')
        .getRawOne<{ min: string | null; max: string | null }>(),
    );

    return {
      min: row?.min !== null && row?.min !== undefined ? Number(row.min) : null,
      max: row?.max !== null && row?.max !== undefined ? Number(row.max) : null,
    };
  }

  async countRecords(patientId: string) {
    return this.rls.withActor((manager) =>
      manager.getRepository(MeasurementRecord).count({
        where: { patient_id: patientId },
      }),
    );
  }

  async lastRecord(patientId: string) {
    return this.rls.withActor((manager) =>
      manager.getRepository(MeasurementRecord).findOne({
        where: { patient_id: patientId },
        order: { recorded_at: 'DESC' },
      }),
    );
  }

  /* ==============================
     Trend Analysis
  ============================== */

  async trend(patientId: string, componentKey: string, limit = 30) {
    return this.rls.withActor((manager) =>
      manager
        .getRepository(MeasurementRecordComponent)
        .createQueryBuilder('c')
        .innerJoin(MeasurementRecord, 'r', 'r.id = c.measurement_record_id')
        .leftJoinAndSelect('r.measurement_definition', 'definition')
        .where('r.patient_id = :patientId', { patientId })
        .andWhere('c.component_key = :componentKey', { componentKey })
        .orderBy('r.recorded_at', 'ASC')
        .limit(limit)
        .getMany(),
    );
  }

  movingAverage(values: number[], window = 5) {
    const result: number[] = [];

    for (let i = 0; i < values.length; i++) {
      const start = Math.max(0, i - window + 1);
      const slice = values.slice(start, i + 1);
      const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
      result.push(avg);
    }

    return result;
  }

  /* ==============================
     Anomaly Detection
  ============================== */

  detectAnomaly(values: number[]) {
    if (values.length < 5) return false;

    const avg = values.reduce((a, b) => a + b, 0) / values.length;

    const variance =
      values.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / values.length;

    const std = Math.sqrt(variance);

    const latest = values[values.length - 1];

    return Math.abs(latest - avg) > std * 2;
  }
}
