import { ConflictException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { PatientMedicationService } from './patientMedication.service';
import { RefillRequestService } from './refillRequest.service';

function createService(transaction: jest.Mock) {
  const refillRepo = { exist: jest.fn().mockResolvedValue(false) };
  return new RefillRequestService(
    refillRepo as unknown as Repository<RefillRequest>,
    {} as Repository<MedicationInventory>,
    {
      getPatientMedicationOrFail: jest.fn().mockResolvedValue({
        patient_medication_id: 'pm1',
        is_active: true,
      }),
    } as unknown as PatientMedicationService,
    { cancelReminderByEntity: jest.fn() } as unknown as ReminderCoreService,
    { transaction } as unknown as DataSource,
  );
}

describe('RefillRequest pending contract', () => {
  it('creates an unassigned pending refill when pharmacy is omitted', async () => {
    const manager = {
      create: jest.fn(
        (_entity: unknown, value: Record<string, unknown>) => value,
      ),
      save: jest.fn((_entity: unknown, value: Record<string, unknown>) =>
        Promise.resolve({ id: 'r1', ...value }),
      ),
      findOne: jest.fn().mockResolvedValue(null),
    };
    const transaction = jest.fn(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
      (callback) => callback(manager),
    );
    const service = createService(transaction);

    await expect(
      service.createRefillRequest('p1', { patient_medication_id: 'pm1' }),
    ).resolves.toEqual(
      expect.objectContaining({ id: 'r1', pharmacy_id: null }),
    );
  });

  it('maps a concurrent pending unique violation to ConflictException', async () => {
    const transaction = jest.fn().mockRejectedValue({
      code: '23505',
      constraint: 'UQ_refill_requests_pending_patient_medication',
    });
    const service = createService(transaction);

    await expect(
      service.createRefillRequest('p1', { patient_medication_id: 'pm1' }),
    ).rejects.toThrow(ConflictException);
  });
});
