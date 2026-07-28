import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { DrugInteraction } from 'src/entities/medication/drug-interaction.entity';
import { PatientMedication } from 'src/entities/medication/patient-medication.entity';

@Injectable()
export class DrugInteractionService {
  constructor(
    @InjectRepository(DrugInteraction)
    private readonly drugInteractionRepo: Repository<DrugInteraction>,

    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,
  ) {}

  async checkInteractionsForNewMedication(
    patientId: string,
    newMedicationId: string,
  ): Promise<DrugInteraction[]> {
    const meds = await this.patientMedicationRepo.find({
      where: {
        patient_id: patientId,
        is_active: true,
      },
      select: ['medication_id'],
    });

    const medicationIds = [
      ...new Set(
        meds
          .map((m) => m.medication_id)
          .filter((id) => id && id !== newMedicationId),
      ),
    ];

    if (!medicationIds.length) {
      return [];
    }

    return this.drugInteractionRepo.find({
      where: [
        {
          medication_a_id: newMedicationId,
          medication_b_id: In(medicationIds),
        },
        {
          medication_b_id: newMedicationId,
          medication_a_id: In(medicationIds),
        },
      ],
      relations: ['medication_a', 'medication_b'],
    });
  }
}
