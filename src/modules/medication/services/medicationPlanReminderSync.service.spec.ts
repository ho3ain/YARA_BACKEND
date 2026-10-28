import { BadRequestException } from '@nestjs/common';
import { MedicationPlanType } from '../contracts/medication-plan-schedule.contract';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { ReminderEntityType } from '../../reminder-core/enums/reminder-entity-type.enum';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { MedicationPlanReminderSyncService } from './medicationPlanReminderSync.service';

function makePlan(overrides: Partial<MedicationPlan> = {}): MedicationPlan {
  return {
    plan_id: 'plan-1',
    patient_medication_id: 'pm-1',
    plan_type: MedicationPlanType.TWICE_DAILY,
    time_of_day: ['09:00:00', '21:00:00'],
    start_date: new Date('2026-09-01T00:00:00Z'),
    end_date: null,
    frequency_count: null,
    frequency_unit: null,
    specific_days: null,
    cycle_on_days: null,
    cycle_off_days: null,
    condition: null,
    quantity_per_dose: '1 قرص',
    expected_at: null,
    ...overrides,
  } as MedicationPlan;
}

function makeCore(overrides: Record<string, unknown> = {}) {
  return {
    cancelReminderByEntity: jest.fn().mockResolvedValue(null),
    resolvePatientTimezone: jest
      .fn()
      .mockResolvedValue('Asia/Tehran'),
    findActiveReminder: jest.fn().mockResolvedValue(null),
    resyncSchedule: jest.fn(),
    createReminder: jest
      .fn()
      .mockImplementation(async (dto: Record<string, unknown>) => ({
        reminder_id: 'r-new',
        ...dto,
      })),
    ...overrides,
  } as unknown as ReminderCoreService & {
    createReminder: jest.Mock;
    resyncSchedule: jest.Mock;
    findActiveReminder: jest.Mock;
    cancelReminderByEntity: jest.Mock;
    resolvePatientTimezone: jest.Mock;
  };
}

describe('MedicationPlanReminderSyncService', () => {
  it('19. creates a linked Reminder for a scheduled plan (patient timezone)', async () => {
    const core = makeCore();
    const service = new MedicationPlanReminderSyncService(core);

    const id = await service.sync(makePlan(), 'p1');

    expect(id).toBe('r-new');
    expect(core.createReminder).toHaveBeenCalledTimes(1);
    const dto = core.createReminder.mock.calls[0][0];
    expect(dto.entity_type).toBe(ReminderEntityType.MEDICATION_PLAN);
    expect(dto.entity_id).toBe('plan-1');
    expect(dto.patient_id).toBe('p1');
    expect(dto.timezone).toBe('Asia/Tehran');
    expect(dto.schedule_config.type).toBe('multiple_times_daily');
    expect(dto.schedule_config.times).toEqual(['09:00:00', '21:00:00']);
    expect(dto.metadata.quantity_per_dose).toBe('1 قرص');
  });

  it('20/21. re-sync is idempotent: existing reminder is updated, never duplicated', async () => {
    const existing = { reminder_id: 'r-existing' };
    const core = makeCore({
      findActiveReminder: jest.fn().mockResolvedValue(existing),
    });
    const service = new MedicationPlanReminderSyncService(core);

    const id = await service.sync(makePlan(), 'p1');

    expect(id).toBe('r-existing');
    expect(core.createReminder).not.toHaveBeenCalled();
    expect(core.resyncSchedule).toHaveBeenCalledTimes(1);
    expect(core.resyncSchedule.mock.calls[0][0]).toBe(existing);
    expect(core.resyncSchedule.mock.calls[0][2]).toBe('Asia/Tehran');
  });

  it('PRN (as_needed) plans never create scheduled reminders', async () => {
    const core = makeCore();
    const service = new MedicationPlanReminderSyncService(core);

    const id = await service.sync(
      makePlan({ plan_type: MedicationPlanType.AS_NEEDED, time_of_day: null }),
      'p1',
    );

    expect(id).toBeNull();
    expect(core.createReminder).not.toHaveBeenCalled();
    expect(core.cancelReminderByEntity).toHaveBeenCalledWith(
      ReminderEntityType.MEDICATION_PLAN,
      'plan-1',
    );
  });

  it('22. a schedule edit goes through resync (stale cleanup happens inside)', async () => {
    const existing = { reminder_id: 'r-existing' };
    const core = makeCore({
      findActiveReminder: jest.fn().mockResolvedValue(existing),
    });
    const service = new MedicationPlanReminderSyncService(core);

    await service.sync(
      makePlan({ time_of_day: ['21:00:00', '05:00:00'] }),
      'p1',
    );

    const [reminder, schedule, tz] = core.resyncSchedule.mock.calls[0];
    expect(reminder).toBe(existing);
    // The mapper canonicalizes daily times into chronological order.
    expect(schedule.times).toEqual(['05:00:00', '21:00:00']);
    expect(tz).toBe('Asia/Tehran');
  });

  it('deleting a plan cancels its reminder (no future notifications)', async () => {
    const core = makeCore();
    const service = new MedicationPlanReminderSyncService(core);

    await service.cancelForPlan('plan-1');

    expect(core.cancelReminderByEntity).toHaveBeenCalledWith(
      ReminderEntityType.MEDICATION_PLAN,
      'plan-1',
    );
  });

  it('rejects invalid schedules before touching the reminder system', async () => {
    const core = makeCore();
    const service = new MedicationPlanReminderSyncService(core);

    await expect(
      service.sync(
        makePlan({
          plan_type: MedicationPlanType.CYCLIC,
          cycle_on_days: 0,
          cycle_off_days: 7,
          time_of_day: ['09:00:00'],
        }),
        'p1',
      ),
    ).rejects.toThrow(BadRequestException);
    expect(core.createReminder).not.toHaveBeenCalled();
  });

  it('carries a bounded plan end_date into the reminder schedule', async () => {
    const core = makeCore();
    const service = new MedicationPlanReminderSyncService(core);

    await service.sync(
      makePlan({ end_date: new Date('2026-09-03T00:00:00Z') }),
      'p1',
    );

    expect(core.createReminder.mock.calls[0][0].schedule_config.end_at).toBe(
      '2026-09-03T23:59:59',
    );
  });

  it('keeps a local-midnight stored start_date on that same calendar day', async () => {
    const core = makeCore();
    const service = new MedicationPlanReminderSyncService(core);

    await service.sync(
      makePlan({
        // PostgreSQL date values can materialize as local midnight in the
        // backend process timezone. Reading that instant through UTC would
        // move the plan one day earlier in positive-offset zones.
        start_date: new Date(2026, 8, 1),
        end_date: new Date(2026, 8, 3),
      }),
      'p1',
    );

    const schedule = core.createReminder.mock.calls[0][0].schedule_config;
    expect(schedule.start_at).toBe('2026-09-01T09:00:00');
    expect(schedule.end_at).toBe('2026-09-03T23:59:59');
  });

  it('passes the patient timezone, never UTC, into the schedule', async () => {
    const core = makeCore({
      resolvePatientTimezone: jest.fn().mockResolvedValue('Asia/Tehran'),
    });
    const service = new MedicationPlanReminderSyncService(core);
    await service.sync(makePlan(), 'p1');
    expect(core.createReminder.mock.calls[0][0].timezone).toBe('Asia/Tehran');
  });
});
