import {
  BadRequestException,
  Body,
  Controller,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { RefillRequestService } from '../services/refillRequest.service';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

import { CreateRefillRequestDto } from '../dto/create-refill-request.dto';

@Controller('medication/my/refill-requests')
@UseGuards(JwtAccessGuard, RolesGuard)
export class RefillRequestController {
  constructor(private readonly service: RefillRequestService) {}

  private getPatientId(req: any) {
    const patientId = req.user?.patient_id;

    if (!patientId) {
      throw new BadRequestException('patient_id is missing from access token');
    }

    return patientId;
  }

  @Post()
  @Roles('patient', 'caregiver')
  create(@Req() req: any, @Body() dto: CreateRefillRequestDto) {
    return this.service.createRefillRequest(this.getPatientId(req), dto);
  }
}
