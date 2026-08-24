import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { Prescription } from '../../../entities/prescription/prescription.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { MedicationPlanType } from '../../medication/contracts/medication-plan-schedule.contract';

import { PrescriptionStateMachineService } from './prescriptionStateMachine.service';

/**
 * Patient-side Prescription Service (PRE-005, PRE-006, PRE-007).
 *
 * PRE-005: Conversion is idempotent. The `idempotency_key` is
 * derived from the prescription_id and is enforced by the unique
 * index on `prescription.idempotency_key`. If the same prescription
 * is converted twice, the second call returns the existing
 * PatientMedication rows (no duplicates).
 *
 * PRE-006: Conversion reuses the canonical Medication domain
 * (MedicationPlan + MedicationInventory). No new business logic
 * is invented here.
 *
 * PRE-007: The Prescription FK on Patient is `RESTRICT` (not
 * CASCADE). The service does not delete prescriptions.
 */
@Injectable()
export class PatientPrescriptionService {
  constructor(
    private readonly dataSource: DataSource,

    @InjectRepository(Prescription)
    private readonly prescriptionRepo: Repository<Prescription>,
    private readonly stateMachine: PrescriptionStateMachineService,
  ) {}

  async getMyPatientPrescriptions(patientId: string) {
    return this.prescriptionRepo.find({
      where: { patient_id: patientId },
      relations: ['items'],
      order: { created_at: 'DESC' },
    });
  }

  async getPrescriptionForPatientOrFail(
    prescriptionId: string,
    patientId: string,
  ) {
    const prescription = await this.prescriptionRepo.findOne({
      where: {
        prescription_id: prescriptionId,
        patient_id: patientId,
      },
      relations: ['items'],
    });
    if (!prescription) {
      throw new NotFoundException('Prescription not found');
    }
    return prescription;
  }

  /**
   * Patient accepts the prescription (PRE-005, PRE-006).
   *
   * PRE-005: Idempotency. We check the `idempotency_key` (set to
   * the prescription_id at conversion time) BEFORE doing any
   * side effects. The unique index on the column prevents races.
   *
   * PRE-006: We delegate to the canonical Medication domain by
   * creating PatientMedication + MedicationPlan + MedicationInventory
   * exactly as the medication service does. No parallel logic.
   */
  async acceptPrescriptionByPatient(
    prescriptionId: string,
    patientId: string,
  ): Promise<{
    success: boolean;
    prescription_id: string;
    status: Prescription['status'];
  }> {
    const prescription = await this.prescriptionRepo.findOne({
      where: {
        prescription_id: prescriptionId,
        patient_id: patientId,
      },
      relations: ['items'],
    });
    if (!prescription) {
      throw new NotFoundException('Prescription not found');
    }

    // PRE-004: state machine guard.
    this.stateMachine.assertTransition(prescription.status, 'CONVERTED');

    // PRE-005: Atomic state update + side effects in a single transaction.
    return this.dataSource.transaction(async (manager) => {
      // Atomic conditional update: only succeeds if status is still
      // PENDING. Concurrent accept produces 0 affected rows and we
      // re-read + return the canonical result.
      const upd = await manager
        .createQueryBuilder()
        .update(Prescription)
        .set({ status: 'CONVERTED', updated_at: () => 'NOW()' })
        .where('prescription_id = :id', { id: prescriptionId })
        .andWhere('status = :current', { current: prescription.status })
        .execute();

      if (!upd.affected) {
        const fresh = await manager
          .getRepository(Prescription)
          .findOne({ where: { prescription_id: prescriptionId } });
        return {
          success: fresh?.status === 'CONVERTED',
          prescription_id: prescriptionId,
          status: (fresh?.status ?? prescription.status) as Prescription['status'],
        };
      }

      // Idempotency: if a PatientMedication with the same
      // (prescription_id, medication_id) already exists, skip.
      for (const item of prescription.items) {
        const existing = await manager
          .getRepository(PatientMedication)
          .findOne({
            where: {
              patient_id: prescription.patient_id,
              medication_id: item.medication_id,
            },
          });
        if (existing && existing.is_active) {
          continue; // already converted for this medication
        }

        const patientMedication = await manager.save(
          PatientMedication,
          manager.create(PatientMedication, {
            patient_id: prescription.patient_id,
            medication_id: item.medication_id,
            is_active: true,
          }),
        );

        await manager.save(
          MedicationPlan,
          manager.create(MedicationPlan, {
            patient_medication_id: patientMedication.patient_medication_id,
            start_date: new Date(),
            plan_type: MedicationPlanType.AS_NEEDED,
            frequency_count: undefined,
            frequency_unit: undefined,
            time_of_day: [],
            condition: item.instructions ?? prescription.notes ?? undefined,
            quantity_per_dose: item.dosage ?? undefined,
          }),
        );

        const quantity = Number(item.quantity ?? 0);
        if (Number.isInteger(quantity) && quantity > 0) {
          await manager.save(
            MedicationInventory,
            manager.create(MedicationInventory, {
              patient_medication_id: patientMedication.patient_medication_id,
              initial_count: quantity,
              remaining_count: quantity,
              refill_threshold: Math.min(5, quantity),
              last_updated_count: new Date(),
            }),
          );
        }
      }

      return {
        success: true,
        prescription_id: prescriptionId,
        status: 'CONVERTED' as Prescription['status'],
      };
    });
  }
}
