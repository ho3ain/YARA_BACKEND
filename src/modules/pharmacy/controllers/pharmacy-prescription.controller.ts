import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  BadRequestException,
} from '@nestjs/common';

import { PharmacyPrescriptionService } from '../services/pharmacyPrescription.service';
import { PrescriptionStatusService } from '../services/prescriptionStatus.service';

import { CreatePrescriptionWithItemsDto } from '../dto/create-prescription-with-items.dto';

import { PrescriptionStatus } from '../../../entities/prescription/prescription.entity';

@Controller('pharmacy/prescription')
export class PharmacyPrescriptionController {
  constructor(
    private readonly prescriptionService: PharmacyPrescriptionService,
    private readonly statusService: PrescriptionStatusService,
  ) {}

  @Post()
  async createPrescription(@Body() dto: CreatePrescriptionWithItemsDto) {
    return this.prescriptionService.createPrescriptionWithItems(dto);
  }

  @Get(':prescription_id')
  async getPrescriptionById(@Param('prescription_id') prescription_id: string) {
    return this.prescriptionService.getPrescriptionById(prescription_id);
  }

  @Patch(':prescription_id/status')
  async updatePrescriptionStatus(
    @Param('prescription_id') prescription_id: string,
    @Body('status') status: string,
  ) {
    if (!status) {
      throw new BadRequestException('status is required');
    }

    const normalizedStatus = status.toUpperCase() as PrescriptionStatus;

    return this.statusService.updatePrescriptionStatus(
      prescription_id,
      normalizedStatus,
    );
  }

  @Patch(':prescription_id/approve')
  async approvePrescription(@Param('prescription_id') prescription_id: string) {
    return this.statusService.approvePrescription(prescription_id);
  }

  @Patch(':prescription_id/reject')
  async rejectPrescription(
    @Param('prescription_id') prescription_id: string,
    @Body('reason') reason: string,
  ) {
    if (!reason) {
      throw new BadRequestException('reason is required');
    }

    return this.statusService.rejectPrescription(prescription_id, reason);
  }

  @Patch(':prescription_id/confirm')
  async confirmPrescriptionByPatient(
    @Param('prescription_id') prescription_id: string,
  ) {
    return this.statusService.confirmPrescriptionByPatient(prescription_id);
  }
}
