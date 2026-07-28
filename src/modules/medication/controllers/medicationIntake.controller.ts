import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { MedicationIntakeService } from '../services/medicationIntake.service';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

import { RecordIntakeDto } from '../dto/record-intake.dto';
import { ListIntakeLogsQueryDto } from '../dto/list-intake-logs-query.dto';

@Controller('medication/my')
@UseGuards(JwtAccessGuard, RolesGuard)
export class MedicationIntakeController {
  constructor(private readonly service: MedicationIntakeService) {}

  private getPatientId(req: any): string {
    const patientId = req.user?.patient_id;

    if (!patientId) {
      throw new BadRequestException('patient_id is missing from access token');
    }

    return patientId;
  }

  @Get('intake-logs/:patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  listLogs(
    @Req() req: any,
    @Param('patientMedicationId', ParseUUIDPipe) patientMedicationId: string,
    @Query() query: ListIntakeLogsQueryDto,
  ) {
    return this.service.listIntakeLogs(
      this.getPatientId(req),
      patientMedicationId,
      query,
    );
  }

  @Post('intake')
  @Roles('patient', 'caregiver')
  record(@Req() req: any, @Body() dto: RecordIntakeDto) {
    return this.service.recordIntake(this.getPatientId(req), dto);
  }
}
