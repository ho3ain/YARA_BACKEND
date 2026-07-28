import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { MedicationInventoryService } from '../services/medicationInventory.service';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

import { CreateMedicationInventoryDto } from '../dto/create-medication-inventory.dto';

@Controller('medication/my/inventory')
@UseGuards(JwtAccessGuard, RolesGuard)
export class MedicationInventoryController {
  constructor(private readonly service: MedicationInventoryService) {}

  private getPatientId(req: any) {
    const patientId = req.user?.patient_id;

    if (!patientId) {
      throw new BadRequestException('patient_id is missing from access token');
    }

    return patientId;
  }

  @Post()
  @Roles('patient', 'caregiver', 'pharmacist')
  upsert(@Req() req: any, @Body() dto: CreateMedicationInventoryDto) {
    return this.service.upsertInventory(this.getPatientId(req), dto);
  }

  @Get(':patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  get(
    @Req() req: any,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
  ) {
    return this.service.getInventory(this.getPatientId(req), id);
  }
}
