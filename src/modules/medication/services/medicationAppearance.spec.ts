import 'reflect-metadata';
import { validate } from 'class-validator';
import { Repository } from 'typeorm';
import { CreatePatientMedicationDto } from '../dto/create-patient-medication.dto';
import { UpdatePatientMedicationDto } from '../dto/update-patient-medication.dto';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import { MedicationAdherenceAnalyticsService } from '../../medication-adherence/services/medicationAdherenceAnalytics.service';
import { DrugInteractionService } from './drugInteraction.service';
import { PatientMedicationService } from './patientMedication.service';
import {
  MEDICATION_APPEARANCE_COLORS,
  MEDICATION_APPEARANCE_ICONS,
} from '../contracts/medication-appearance.contract';

describe('patient medication appearance', () => {
  it('validates stable tokens on create/update and permits null to reset', async () => {
    const valid = Object.assign(new UpdatePatientMedicationDto(), {
      appearance_icon: 'Syringe',
      appearance_color: 'sky',
    });
    expect(await validate(valid)).toHaveLength(0);
    const cleared = Object.assign(new UpdatePatientMedicationDto(), {
      appearance_icon: null,
      appearance_color: null,
    });
    expect(await validate(cleared)).toHaveLength(0);
    const invalid = Object.assign(new UpdatePatientMedicationDto(), {
      appearance_icon: '<script>',
      appearance_color: '#ffffff',
    });
    const errors = await validate(invalid);
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['appearance_icon', 'appearance_color']),
    );
    const create = Object.assign(new CreatePatientMedicationDto(), {
      custom_name: 'example',
      appearance_icon: 'Pill',
      appearance_color: 'mint',
      condition_state: 'PREFER_NOT_TO_SAY',
    });
    expect(await validate(create)).toHaveLength(0);
  });

  it('accepts every stable old and new choice on both create and update', async () => {
    expect(MEDICATION_APPEARANCE_ICONS).toHaveLength(63);
    expect(MEDICATION_APPEARANCE_COLORS).toHaveLength(28);
    expect(new Set(MEDICATION_APPEARANCE_ICONS).size).toBe(63);
    expect(new Set(MEDICATION_APPEARANCE_COLORS).size).toBe(28);
    for (const token of MEDICATION_APPEARANCE_ICONS) {
      expect(token.length).toBeLessThanOrEqual(32);
      expect(
        await validate(
          Object.assign(new UpdatePatientMedicationDto(), {
            appearance_icon: token,
          }),
        ),
      ).toHaveLength(0);
      const create = Object.assign(new CreatePatientMedicationDto(), {
        custom_name: 'test',
        condition_state: 'PREFER_NOT_TO_SAY',
        appearance_icon: token,
      });
      expect(await validate(create)).toHaveLength(0);
    }
    for (const token of MEDICATION_APPEARANCE_COLORS) {
      expect(token.length).toBeLessThanOrEqual(32);
      expect(
        await validate(
          Object.assign(new UpdatePatientMedicationDto(), {
            appearance_color: token,
          }),
        ),
      ).toHaveLength(0);
      const create = Object.assign(new CreatePatientMedicationDto(), {
        custom_name: 'test',
        condition_state: 'PREFER_NOT_TO_SAY',
        appearance_color: token,
      });
      expect(await validate(create)).toHaveLength(0);
    }
  });

  it('stores and clears both preferences without changing medication ownership', async () => {
    const entity = {
      patient_medication_id: 'pm',
      patient_id: 'patient',
      is_active: true,
      appearance_icon: null,
      appearance_color: null,
      critical_reminder_enabled: false,
      updated_at: new Date('2026-01-01T00:00:00Z'),
    } as PatientMedication;
    const repo = {
      findOne: jest.fn().mockResolvedValue(entity),
      save: jest.fn((value: PatientMedication) => Promise.resolve(value)),
    };
    const service = new PatientMedicationService(
      repo as unknown as Repository<PatientMedication>,
      {} as Repository<Medication>,
      {} as DrugInteractionService,
      {} as MedicationAdherenceAnalyticsService,
    );
    const saved = await service.updatePatientMedication('patient', 'pm', {
      appearance_icon: 'Syringe',
      appearance_color: 'sky',
    });
    expect(saved).toMatchObject({
      patient_id: 'patient',
      appearance_icon: 'Syringe',
      appearance_color: 'sky',
    });
    const cleared = await service.updatePatientMedication('patient', 'pm', {
      appearance_icon: null,
      appearance_color: null,
    });
    expect(cleared).toMatchObject({
      patient_id: 'patient',
      appearance_icon: null,
      appearance_color: null,
    });
  });
});
