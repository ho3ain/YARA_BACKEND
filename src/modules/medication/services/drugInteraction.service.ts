import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import {
  DrugInteraction,
  DrugInteractionSeverity,
} from '../../../entities/medication/drug-interaction.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';

export function canonicalMedicationPair(
  medicationAId: string,
  medicationBId: string,
): [string, string] {
  if (medicationAId === medicationBId) {
    throw new BadRequestException('A medication cannot interact with itself');
  }
  return medicationAId < medicationBId
    ? [medicationAId, medicationBId]
    : [medicationBId, medicationAId];
}

@Injectable()
export class DrugInteractionService {
  constructor(
    @InjectRepository(DrugInteraction)
    private readonly drugInteractionRepo: Repository<DrugInteraction>,
    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,
  ) {}

  async createInteraction(input: {
    medication_a_id: string;
    medication_b_id: string;
    severity: DrugInteractionSeverity;
    description?: string;
  }): Promise<DrugInteraction> {
    const [medication_a_id, medication_b_id] = canonicalMedicationPair(
      input.medication_a_id,
      input.medication_b_id,
    );
    return this.drugInteractionRepo.save(
      this.drugInteractionRepo.create({
        ...input,
        medication_a_id,
        medication_b_id,
      }),
    );
  }

  async checkInteractionsForNewMedication(
    patientId: string,
    newMedicationId: string,
    /**
     * Optional transaction from the caller. `patient_medications` is protected by
     * row-level security, so when the caller already opened an actor-bound
     * transaction this read must use the same connection instead of the pool.
     */
    manager?: EntityManager,
  ): Promise<DrugInteraction[]> {
    const repo =
      manager?.getRepository(PatientMedication) ?? this.patientMedicationRepo;
    const meds = await repo.find({
      where: { patient_id: patientId, is_active: true },
      select: ['medication_id'],
    });
    const medicationIds = [
      ...new Set(
        meds
          .map((medication) => medication.medication_id)
          .filter((id) => id && id !== newMedicationId),
      ),
    ];
    if (!medicationIds.length) return [];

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
