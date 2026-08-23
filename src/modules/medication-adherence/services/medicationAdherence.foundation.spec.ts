import { Repository } from 'typeorm';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationIntakeStatus } from '../../medication/utils/medicationIntakeStatus.enum';
import { AdherenceStatus } from '../enums/adherence-status.enum';
import { MedicationAdherenceSyncService } from './medicationAdherence.service';

function createService(existing: MedicationAdherence | null = null) {
  const execute = jest.fn().mockResolvedValue({});
  const query = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    orUpdate: jest.fn().mockReturnThis(),
    execute,
  };
  const repository = {
    findOne: jest.fn().mockResolvedValue(existing),
    createQueryBuilder: jest.fn().mockReturnValue(query),
    save: jest.fn(),
  };
  return {
    service: new MedicationAdherenceSyncService(
      repository as unknown as Repository<MedicationAdherence>,
    ),
    repository,
    query,
    execute,
  };
}

function intake(takenAt: string): MedicationIntakeLog {
  return {
    log_id: 'log1',
    patient_medication_id: 'pm1',
    medication_plan_id: 'plan1',
    expected_at: new Date('2026-08-23T08:00:00Z'),
    taken_at: new Date(takenAt),
    scheduled_time: null,
    status: MedicationIntakeStatus.TAKEN,
    dose_taken: 1,
    note: null,
  } as MedicationIntakeLog;
}

describe('MedicationAdherenceSyncService projection synchronization', () => {
  it('projects a normal Intake as TAKEN', async () => {
    const { service, query } = createService();
    await expect(
      service.syncFromIntake(intake('2026-08-23T08:10:00Z')),
    ).resolves.toEqual(
      expect.objectContaining({ synced: true, status: AdherenceStatus.TAKEN }),
    );
    expect(query.values).toHaveBeenCalledWith(
      expect.objectContaining({ status: AdherenceStatus.TAKEN }),
    );
  });

  it('projects a delayed Intake as LATE', async () => {
    const { service, query } = createService();
    await service.syncFromIntake(intake('2026-08-23T09:00:00Z'));
    expect(query.values).toHaveBeenCalledWith(
      expect.objectContaining({ status: AdherenceStatus.LATE }),
    );
  });

  it('uses a unique-key upsert so repeated projection is idempotent', async () => {
    const { service, query, execute } = createService();
    const log = intake('2026-08-23T08:10:00Z');
    await service.syncFromIntake(log);
    await service.syncFromIntake(log);

    expect(execute).toHaveBeenCalledTimes(2);
    expect(query.orUpdate).toHaveBeenCalledWith(
      ['medication_plan_id', 'taken_at', 'status'],
      ['patient_medication_id', 'expected_at'],
    );
  });

  it('keeps Intake authoritative when no Plan can be resolved', async () => {
    const { service, execute } = createService();
    const log = intake('2026-08-23T08:10:00Z');
    log.medication_plan_id = null;

    await expect(service.syncFromIntake(log)).resolves.toEqual({
      synced: false,
      reason: 'MEDICATION_PLAN_ID_REQUIRED',
    });
    expect(execute).not.toHaveBeenCalled();
  });
});
