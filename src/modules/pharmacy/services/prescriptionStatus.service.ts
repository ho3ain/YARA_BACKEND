import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  Prescription,
  PrescriptionStatus,
} from '../../../entities/prescription/prescription.entity';
import { PrescriptionStateMachineService } from '../../prescription/services/prescriptionStateMachine.service';

/**
 * Legacy adapter for the Pharmacy-side prescription status
 * service. The canonical state machine is now
 * PrescriptionStateMachineService (PRE-004). This service
 * delegates to it.
 */
@Injectable()
export class PrescriptionStatusService {
  constructor(
    @InjectRepository(Prescription)
    private readonly prescriptionRepo: Repository<Prescription>,
    private readonly stateMachine: PrescriptionStateMachineService,
  ) {}

  async updatePrescriptionStatus(
    prescription_id: string,
    nextStatus: PrescriptionStatus,
  ) {
    const prescription = await this.prescriptionRepo.findOne({
      where: { prescription_id },
    });
    if (!prescription) {
      throw new BadRequestException('Prescription not found');
    }
    this.stateMachine.assertTransition(prescription.status, nextStatus);
    prescription.status = nextStatus;
    return this.prescriptionRepo.save(prescription);
  }

  async approvePrescription(prescription_id: string) {
    return this.updatePrescriptionStatus(prescription_id, 'ACCEPTED');
  }

  async rejectPrescription(prescription_id: string, reason: string) {
    const prescription = await this.prescriptionRepo.findOne({
      where: { prescription_id },
    });
    if (!prescription) {
      throw new BadRequestException('Prescription not found');
    }
    this.stateMachine.assertTransition(prescription.status, 'REJECTED');
    prescription.status = 'REJECTED';
    prescription.notes = `${prescription.notes ?? ''}\nRejected reason: ${reason}`;
    return this.prescriptionRepo.save(prescription);
  }

  async confirmPrescriptionByPatient(prescription_id: string) {
    return this.updatePrescriptionStatus(prescription_id, 'CONVERTED');
  }
}
