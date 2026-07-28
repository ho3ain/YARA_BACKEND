import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from '@nestjs/common';

import { DrugInteractionService } from '../services/drugInteraction.service';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

@Controller('medication/my/interactions')
@UseGuards(JwtAccessGuard, RolesGuard)
export class DrugInteractionController {
  constructor(private readonly service: DrugInteractionService) {}

  private getPatientId(req: any) {
    const patientId = req.user?.patient_id;

    if (!patientId) {
      throw new BadRequestException('patient_id is missing from access token');
    }

    return patientId;
  }

  @Get(':medicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  check(@Req() req: any, @Param('medicationId', ParseUUIDPipe) id: string) {
    return this.service.checkInteractionsForNewMedication(
      this.getPatientId(req),
      id,
    );
  }
}
