import { Controller, Post, Body, Req } from '@nestjs/common';
import { MeasurementRecordService } from '../services/MeasurementRecord.service';
import { CreateMeasurementRecordDto } from '../dto/create-record.dto';

@Controller('measurement/records')
export class MeasurementRecordController {
  constructor(private readonly service: MeasurementRecordService) {}

  @Post()
  async create(@Req() req: any, @Body() dto: CreateMeasurementRecordDto) {
    return this.service.create(req.user.id, dto);
  }
}
