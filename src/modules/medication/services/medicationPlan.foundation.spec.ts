import { Repository } from 'typeorm';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { MedicationPlanType } from '../contracts/medication-plan-schedule.contract';
import { MedicationPlanService } from './medicationPlan.service';
import { PatientMedicationService } from './patientMedication.service';

describe('MedicationPlan schedule definition', () => {
  it('creates a plan without creating an expected occurrence timestamp', async () => {
    const repository = {
      create: jest.fn((value: MedicationPlan) => value),
      save: jest.fn((value: MedicationPlan) => Promise.resolve(value)),
    };
    const service = new MedicationPlanService(
      repository as unknown as Repository<MedicationPlan>,
      {
        getPatientMedicationOrFail: jest.fn().mockResolvedValue({
          patient_medication_id: 'pm1',
        }),
      } as unknown as PatientMedicationService,
    );

    const result = await service.createMedicationPlan('p1', {
      patient_medication_id: 'pm1',
      plan_type: MedicationPlanType.ONCE_DAILY,
      time_of_day: ['08:00'],
    });

    expect(result.expected_at).toBeNull();
    expect(result.plan_type).toBe(MedicationPlanType.ONCE_DAILY);
    expect(result.start_date).toBeInstanceOf(Date);
  });
});
