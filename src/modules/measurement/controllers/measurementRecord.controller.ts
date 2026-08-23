import { Body, Controller, Post } from '@nestjs/common';
import { MeasurementRecordService } from '../services/MeasurementRecord.service';
import { CreateMeasurementRecordDto } from '../dto/create-record.dto';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@Controller('measurement/records')
export class MeasurementRecordController {
  constructor(private readonly service: MeasurementRecordService) {}

  @Post()
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateMeasurementRecordDto,
  ) {
    return this.service.create(actor.user_id, dto);
  }
}
