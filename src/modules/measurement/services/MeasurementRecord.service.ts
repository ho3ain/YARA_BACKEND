import { Injectable } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';

import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { MeasurementRecordComponent } from '../../../entities/measurement/measurement-record-component.entity';

import { CreateMeasurementRecordDto } from '../dto/create-record.dto';

import { EncryptionService } from '../../security/services/encryption.service';
import { AuditService } from '../../audit/services/audit.service';

@Injectable()
export class MeasurementRecordService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly encryption: EncryptionService,
    private readonly auditService: AuditService,

    @InjectQueue('measurement-alert')
    private readonly alertQueue: Queue,

    @InjectRepository(MeasurementRecord)
    private readonly recordRepo: Repository<MeasurementRecord>,

    @InjectRepository(MeasurementRecordComponent)
    private readonly componentRepo: Repository<MeasurementRecordComponent>,
  ) {}

  async create(userId: string, dto: CreateMeasurementRecordDto) {
    const savedRecord = await this.dataSource.transaction(async (manager) => {
      const record = manager.create(MeasurementRecord, {
        owner_user_id: userId,
        recipient_id: dto.recipient_id,
        measurement_definition_id: dto.measurement_definition_id,
        measurement_plan_id: dto.measurement_plan_id,
        source: dto.source,
        entered_unit_code: dto.entered_unit_code,
        normalized_unit_code: dto.entered_unit_code,
        recorded_at: new Date(),
        note: dto.note,
      });

      const saved = await manager.save(record);

      const components: MeasurementRecordComponent[] = [];

      for (const c of dto.components) {
        const comp = manager.create(MeasurementRecordComponent, {
          measurement_record_id: saved.id, // uuid -> string ✅
          component_key: c.component_key,
          value: Number(c.value),
          normalized_value: Number(c.value), // باید number باشد ✅
        });

        components.push(comp);
      }

      await manager.save(MeasurementRecordComponent, components);

      return saved;
    });

    await this.alertQueue.add('analyze', {
      recordId: savedRecord.id,
    });

    await this.auditService.log({
      entityType: 'measurement_record',
      entityId: savedRecord.id,
      action: 'create',
      userId,
      payload: {
        recipient_id: dto.recipient_id,
        measurement_definition_id: dto.measurement_definition_id,
      },
    });

    return savedRecord;
  }
}
