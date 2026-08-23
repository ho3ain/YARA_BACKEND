import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Medication } from '../../../entities/medication/medication.entity';
import { MedicationAdherenceAnalyticsService } from '../../medication-adherence/services/medicationAdherenceAnalytics.service';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { DrugInteractionService } from './drugInteraction.service';
import { PatientMedicationService } from './patientMedication.service';

describe('PatientMedication active uniqueness', () => {
  it('maps a concurrent partial-unique violation to ConflictException', async () => {
    const queryBuilder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getExists: jest.fn().mockResolvedValue(false),
    };
    const patientMedicationRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      create: jest.fn((value: PatientMedication) => value),
      save: jest.fn().mockRejectedValue({
        code: '23505',
        constraint: 'UQ_patient_medications_active',
      }),
    };
    const medicationRepo = {
      findOne: jest.fn().mockResolvedValue({ medication_id: 'm1' }),
    };
    const service = new PatientMedicationService(
      patientMedicationRepo as unknown as Repository<PatientMedication>,
      medicationRepo as unknown as Repository<Medication>,
      {
        checkInteractionsForNewMedication: jest.fn().mockResolvedValue([]),
      } as unknown as DrugInteractionService,
      {} as MedicationAdherenceAnalyticsService,
    );

    await expect(
      service.addPatientMedication('p1', { medication_id: 'm1' }),
    ).rejects.toThrow(ConflictException);
  });
});
