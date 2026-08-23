import { EventEmitter2 } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { MedicationPlanType } from '../../medication/contracts/medication-plan-schedule.contract';
import { MedicationIntakeStatus } from '../../medication/utils/medicationIntakeStatus.enum';
import { AdherenceStatus } from '../enums/adherence-status.enum';
import { MedicationOccurrenceReconciliationService } from './medicationOccurrenceReconciliation.service';

function plan(): MedicationPlan {
  return {
    plan_id: 'plan1',
    patient_medication_id: 'pm1',
    start_date: new Date('2026-08-23T00:00:00Z'),
    end_date: null,
    plan_type: MedicationPlanType.ONCE_DAILY,
    frequency_count: null,
    frequency_unit: null,
    specific_days: null,
    time_of_day: ['08:00:00'],
    cycle_on_days: null,
    cycle_off_days: null,
    condition: null,
    quantity_per_dose: null,
    expected_at: null,
    patient_medication: {
      patient_medication_id: 'pm1',
      patient_id: 'p1',
      is_active: true,
      patient: { timezone: 'UTC' } as Patient,
    } as PatientMedication,
  } as MedicationPlan;
}

function setup(intakes: MedicationIntakeLog[] = []) {
  const execute = jest.fn().mockResolvedValue({});
  const query = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    orUpdate: jest.fn().mockReturnThis(),
    execute,
  };
  const service = new MedicationOccurrenceReconciliationService(
    {
      find: jest.fn().mockResolvedValue([plan()]),
    } as unknown as Repository<MedicationPlan>,
    {
      find: jest.fn().mockResolvedValue(intakes),
    } as unknown as Repository<MedicationIntakeLog>,
    {
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn().mockReturnValue(query),
    } as unknown as Repository<MedicationAdherence>,
    { emit: jest.fn() } as unknown as EventEmitter2,
  );
  return { service, query, execute };
}

const from = new Date('2026-08-23T07:00:00Z');
const to = new Date('2026-08-23T12:00:00Z');

describe('recoverable medication occurrence reconciliation', () => {
  it('recovers a MISSED occurrence after scheduler downtime', async () => {
    const { service, query } = setup();
    await expect(service.reconcileRange(from, to, to)).resolves.toEqual({
      plans: 1,
      occurrences: 1,
    });
    expect(query.values).toHaveBeenCalledWith([
      expect.objectContaining({
        expected_at: new Date('2026-08-23T08:00:00Z'),
        status: AdherenceStatus.MISSED,
      }),
    ]);
  });

  it('uses operational Intake and prevents a false MISSED projection', async () => {
    const intake = {
      patient_medication_id: 'pm1',
      medication_plan_id: 'plan1',
      expected_at: new Date('2026-08-23T08:00:00Z'),
      taken_at: new Date('2026-08-23T08:10:00Z'),
      status: MedicationIntakeStatus.TAKEN,
    } as MedicationIntakeLog;
    const { service, query } = setup([intake]);
    await service.reconcileRange(from, to, to);

    expect(query.values).toHaveBeenCalledWith([
      expect.objectContaining({
        status: AdherenceStatus.TAKEN,
        taken_at: intake.taken_at,
      }),
    ]);
  });

  it('is idempotent through the canonical occurrence unique-key upsert', async () => {
    const { service, query, execute } = setup();
    await service.reconcileRange(from, to, to);
    await service.reconcileRange(from, to, to);

    expect(execute).toHaveBeenCalledTimes(2);
    expect(query.orUpdate).toHaveBeenCalledWith(
      ['medication_plan_id', 'taken_at', 'status'],
      ['patient_medication_id', 'expected_at'],
    );
  });
});
