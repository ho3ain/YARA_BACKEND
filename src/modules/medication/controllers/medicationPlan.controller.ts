import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { MedicationPlanService } from '../services/medicationPlan.service';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

import { CreateMedicationPlanDto } from '../dto/create-medication-plan.dto';
import { UpdateMedicationPlanDto } from '../dto/update-medication-plan.dto';

@Controller('medication/my/plans')
@UseGuards(JwtAccessGuard, RolesGuard)
export class MedicationPlanController {
  constructor(private readonly service: MedicationPlanService) {}

  private getPatientId(req: any) {
    const patientId = req.user?.patient_id;

    if (!patientId) {
      throw new BadRequestException('patient_id is missing from access token');
    }

    return patientId;
  }

  @Get()
  @Roles('patient', 'caregiver', 'pharmacist')
  list(@Req() req: any) {
    return this.service.listMedicationPlans(this.getPatientId(req));
  }

  @Post()
  @Roles('patient', 'caregiver', 'pharmacist')
  create(@Req() req: any, @Body() dto: CreateMedicationPlanDto) {
    return this.service.createMedicationPlan(this.getPatientId(req), dto);
  }

  @Patch(':planId')
  @Roles('patient', 'caregiver', 'pharmacist')
  update(
    @Req() req: any,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: UpdateMedicationPlanDto,
  ) {
    return this.service.updateMedicationPlan(
      this.getPatientId(req),
      planId,
      dto,
    );
  }

  @Delete(':planId')
  @Roles('patient', 'caregiver', 'pharmacist')
  delete(@Req() req: any, @Param('planId', ParseUUIDPipe) planId: string) {
    return this.service.deleteMedicationPlan(this.getPatientId(req), planId);
  }
}
