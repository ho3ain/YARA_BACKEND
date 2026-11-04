import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { MeasurementRecordComponent } from '../../../entities/measurement/measurement-record-component.entity';
import { RlsContextService } from '../../security/services/rls-context.service';

@Injectable()
export class MeasurementAlertService {
  constructor(
    @InjectRepository(MeasurementRecord)
    private readonly recordRepo: Repository<MeasurementRecord>,

    @InjectRepository(MeasurementRecordComponent)
    private readonly componentRepo: Repository<MeasurementRecordComponent>,

    private readonly rls: RlsContextService,
  ) {}

  async analyzeRecord(recordId: string) {
    // Runs on the queue with no authenticated actor. DR-11/Q3: the worker
    // uses its own named, purpose-specific identity (`measurement-alert`,
    // migration 1799800000000) — SELECT-only on the measurement tables. It
    // never impersonates the patient, and no other system context (and no
    // retired one, e.g. admin-health) can read through this path. Reading
    // the record it was queued for is the entire scope of the identity.
    const { record, components } = await this.rls.withService(
      'measurement-alert',
      async (manager) => {
        const found = await manager.getRepository(MeasurementRecord).findOne({
          where: { id: recordId },
        });
        if (!found) {
          throw new NotFoundException('Measurement record not found');
        }
        const parts = await manager
          .getRepository(MeasurementRecordComponent)
          .find({ where: { measurement_record_id: recordId } });
        return { record: found, components: parts };
      },
    );

    // TODO: real threshold logic here
    console.log(`Analyzing record ${recordId}`, components.length);

    return true;
  }
}
