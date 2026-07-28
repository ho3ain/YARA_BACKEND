import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  Prescription,
  PrescriptionStatus,
} from '../../../entities/prescription/prescription.entity';

@Injectable()
export class PrescriptionStatusService {
  constructor(
    @InjectRepository(Prescription)
    private readonly prescriptionRepo: Repository<Prescription>,
  ) {}

  private validateStatusTransition(
    current: PrescriptionStatus,
    next: PrescriptionStatus,
  ) {
    const transitions: Record<PrescriptionStatus, PrescriptionStatus[]> = {
      PENDING: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
      ACCEPTED: ['CONVERTED', 'CANCELLED'],
      REJECTED: [],
      CONVERTED: [],
      CANCELLED: [],
    };

    if (!transitions[current]?.includes(next)) {
      throw new BadRequestException(
        `Invalid status transition: ${current} -> ${next}`,
      );
    }
  }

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

    this.validateStatusTransition(prescription.status, nextStatus);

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

    this.validateStatusTransition(prescription.status, 'REJECTED');

    prescription.status = 'REJECTED';

    prescription.notes = `${prescription.notes ?? ''}\nRejected reason: ${reason}`;

    return this.prescriptionRepo.save(prescription);
  }

  async confirmPrescriptionByPatient(prescription_id: string) {
    return this.updatePrescriptionStatus(prescription_id, 'CONVERTED');
  }
}
