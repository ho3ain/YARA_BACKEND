import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  Prescription,
  PrescriptionStatus,
} from '../../../entities/prescription/prescription.entity';
import { PrescriptionStateMachineService } from '../../prescription/services/prescriptionStateMachine.service';

/**
 * Pharmacy-side prescription status service.
 *
 * The canonical state machine is PrescriptionStateMachineService
 * (PRE-004). This service delegates to it AND uses atomic
 * conditional UPDATE to prevent race conditions (PH1-CONC-001).
 *
 * Atomicity contract:
 *   - `assertTransition` validates the from->to rule.
 *   - The actual mutation uses `UPDATE ... WHERE id = ? AND status = ?`
 *     so that concurrent transitions cannot silently overwrite each other.
 *   - If the update affects 0 rows, we re-read; if the row no longer
 *     exists -> 404, if its status changed -> 409 Conflict.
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
    const current = await this.prescriptionRepo.findOne({
      where: { prescription_id },
    });
    if (!current) {
      throw new BadRequestException('Prescription not found');
    }
    this.stateMachine.assertTransition(current.status, nextStatus);

    // Atomic conditional UPDATE: prevents lost updates from
    // concurrent transitions (PH1-CONC-001).
    const updateResult = await this.prescriptionRepo
      .createQueryBuilder()
      .update(Prescription)
      .set({ status: nextStatus })
      .where('prescription_id = :id AND status = :from', {
        id: prescription_id,
        from: current.status,
      })
      .execute();

    if (updateResult.affected === 0) {
      // Another writer changed the status between our READ and UPDATE.
      const fresh = await this.prescriptionRepo.findOne({
        where: { prescription_id },
      });
      if (!fresh) {
        throw new BadRequestException('Prescription not found');
      }
      throw new BadRequestException(
        `Prescription status changed concurrently (now ${fresh.status}); retry with fresh state`,
      );
    }

    return this.prescriptionRepo.findOne({ where: { prescription_id } });
  }

  async approvePrescription(prescription_id: string) {
    return this.updatePrescriptionStatus(prescription_id, 'ACCEPTED');
  }

  async rejectPrescription(prescription_id: string, reason: string) {
    const current = await this.prescriptionRepo.findOne({
      where: { prescription_id },
    });
    if (!current) {
      throw new BadRequestException('Prescription not found');
    }
    this.stateMachine.assertTransition(current.status, 'REJECTED');

    // Atomic conditional UPDATE on both status AND notes to
    // prevent lost updates of either field (PH1-CONC-001).
    const newNotes = `${current.notes ?? ''}\nRejected reason: ${reason}`;
    const updateResult = await this.prescriptionRepo
      .createQueryBuilder()
      .update(Prescription)
      .set({ status: 'REJECTED', notes: newNotes })
      .where('prescription_id = :id AND status = :from', {
        id: prescription_id,
        from: current.status,
      })
      .execute();

    if (updateResult.affected === 0) {
      const fresh = await this.prescriptionRepo.findOne({
        where: { prescription_id },
      });
      if (!fresh) {
        throw new BadRequestException('Prescription not found');
      }
      throw new BadRequestException(
        `Prescription status changed concurrently (now ${fresh.status}); retry with fresh state`,
      );
    }

    return this.prescriptionRepo.findOne({ where: { prescription_id } });
  }

  async confirmPrescriptionByPatient(prescription_id: string) {
    return this.updatePrescriptionStatus(prescription_id, 'CONVERTED');
  }
}
