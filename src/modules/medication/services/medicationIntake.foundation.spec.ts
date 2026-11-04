import { AuditService } from '../../audit/services/audit.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationAdherenceSyncService } from '../../medication-adherence/services/medicationAdherence.service';
import { AdherenceStatus } from '../../medication-adherence/enums/adherence-status.enum';
import { MedicationDepletionService } from './medicationDepletion.service';
import { MedicationIntakeService } from './medicationIntake.service';
import { MedicationStreakService } from './medicationStreak.service';
import { PatientMedicationService } from './patientMedication.service';

function setup(duplicate = false) {
  const manager = {
    exists: jest.fn().mockResolvedValue(duplicate),
    create: jest.fn(
      (_entity: unknown, value: Record<string, unknown>) => value,
    ),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
    findOne: jest.fn().mockResolvedValue(null),
    getRepository: jest
      .fn()
      .mockReturnValue({
        findOne: jest
          .fn()
          .mockResolvedValue({
            plan_id: 'plan1',
            patient_medication_id: 'pm1',
          }),
      }),
  };
  const intakeRepo = {
    manager: {
      transaction: jest.fn(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
        (callback) => callback(manager),
      ),
    },
  };
  const adherenceSync = {
    syncFromIntake: jest.fn().mockResolvedValue({
      synced: true,
      status: AdherenceStatus.TAKEN,
    }),
  };
  const service = new MedicationIntakeService(
    intakeRepo as unknown as Repository<MedicationIntakeLog>,
    {
      getPatientMedicationOrFail: jest.fn().mockResolvedValue({
        patient_medication_id: 'pm1',
        is_active: true,
      }),
    } as unknown as PatientMedicationService,
    { recordDose: jest.fn() } as unknown as MedicationStreakService,
    { updatePrediction: jest.fn() } as unknown as MedicationDepletionService,
    adherenceSync as unknown as MedicationAdherenceSyncService,
    { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
    {
      lockCurrentCaregiverAccess: jest.fn().mockResolvedValue('patient'),
    } as unknown as PatientAccessService,
  );
  return { service, adherenceSync, manager };
}

describe('MedicationIntakeService operational source contract', () => {
  it('persists Intake before synchronizing the Adherence projection', async () => {
    const { service, adherenceSync, manager } = setup();
    const result = await service.recordIntake('p1', 'actor-1', {
      patient_medication_id: 'pm1',
      medication_plan_id: 'plan1',
      expected_at: '2026-08-23T08:00:00Z',
      taken_at: '2026-08-23T08:10:00Z',
    });

    expect(adherenceSync.syncFromIntake).toHaveBeenCalledWith(
      expect.objectContaining({
        patient_medication_id: 'pm1',
        medication_plan_id: 'plan1',
      }),
      manager,
    );
    expect(result).toEqual(
      expect.objectContaining({ adherence_status: AdherenceStatus.TAKEN }),
    );
  });

  it('does not create a second operational Intake for the same occurrence', async () => {
    const { service, adherenceSync } = setup(true);
    await expect(
      service.recordIntake('p1', 'actor-1', {
        patient_medication_id: 'pm1',
        medication_plan_id: 'plan1',
        expected_at: '2026-08-23T08:00:00Z',
      }),
    ).rejects.toThrow(ConflictException);
    expect(adherenceSync.syncFromIntake).not.toHaveBeenCalled();
  });
});
