import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Request } from 'express';

import { PrescriptionManagementService } from '../services/prescriptionManagement.service';
import { CreatePrescriptionDto } from '../dto/create-prescription.dto';
import { SearchPrescriptionsDto } from '../dto/search-prescription.dto';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';

interface JwtRequest extends Request {
  user: {
    user_id: string;
    role: string;
  };
}

@Controller('pharmacist/prescriptions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PHARMACIST')
export class PharmacistPrescriptionController {
  constructor(
    private readonly prescriptionService: PrescriptionManagementService,
  ) {}

  @Post()
  createPrescription(
    @Req() req: JwtRequest,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: CreatePrescriptionDto,
  ) {
    return this.prescriptionService.createPrescription(req.user.user_id, dto);
  }

  @Get('search')
  searchPharmacistPrescriptions(
    @Req() req: JwtRequest,
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    dto: SearchPrescriptionsDto,
  ) {
    return this.prescriptionService.searchPharmacistPrescriptions(
      req.user.user_id,
      dto,
    );
  }
}
