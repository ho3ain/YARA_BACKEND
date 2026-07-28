import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { MeasurementRecordComponent } from '../../../entities/measurement/measurement-record-component.entity';

@Injectable()
export class MeasurementAlertService {
  constructor(
    @InjectRepository(MeasurementRecord)
    private readonly recordRepo: Repository<MeasurementRecord>,

    @InjectRepository(MeasurementRecordComponent)
    private readonly componentRepo: Repository<MeasurementRecordComponent>,
  ) {}

  async analyzeRecord(recordId: string) {
    const record = await this.recordRepo.findOne({
      where: { id: recordId },
    });

    if (!record) {
      throw new NotFoundException('Measurement record not found');
    }

    const components = await this.componentRepo.find({
      where: { measurement_record_id: recordId },
    });

    // TODO: real threshold logic here
    console.log(`Analyzing record ${recordId}`, components.length);

    return true;
  }
}
