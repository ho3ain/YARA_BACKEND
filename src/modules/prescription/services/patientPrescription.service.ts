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

@Injectable()
export class PatientPrescriptionService {
  constructor(
    private readonly dataSource: DataSource,

    @InjectRepository(Prescription)
    private readonly prescriptionRepo: Repository<Prescription>,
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

  async acceptPrescriptionByPatient(prescriptionId: string, patientId: string) {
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

    if (prescription.status !== 'PENDING') {
      throw new BadRequestException(
        `Cannot accept prescription in ${prescription.status}`,
      );
    }

    return this.dataSource.transaction(async (manager) => {
      for (const item of prescription.items) {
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

      prescription.status = 'CONVERTED';

      await manager.save(prescription);

      return {
        success: true,
        prescription_id: prescription.prescription_id,
        status: prescription.status,
      };
    });
  }
}
