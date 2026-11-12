import { ReminderScheduleUtil } from '../../reminder-core/utils/reminderSchedule.util';
import { Repository } from 'typeorm';
import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import { SymptomPlanItem } from '../../../entities/symptom/symptomPlanItem.entity';
import { SymptomReminderLink } from '../../../entities/symptom/symptom-reminder-link.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { SymptomSubjectService } from './symptomSubject.service';
import { SymptomPlanService } from './symptomPlan.service';
import { SymptomFrequencyType } from '../../../entities/symptom/symptomPlan.entity';
import { ConflictException } from '@nestjs/common';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };
const patient = {
  patient_id: 'p1',
  user_id: 'u1',
  timezone: 'UTC',
} as unknown as Patient;

describe('SymptomPlanService — Epic 8 canonical contract', () => {
  it('persists Patient/Actor and creates one canonical Reminder/Link', async () => {
    const planRepo = {
      create: jest.fn((value: SymptomPlan) => value),
      save: jest.fn(async (value: SymptomPlan) => ({
        ...value,
        plan_id: 'plan-1',
      })),
      // createPlan() reads the plan back through findOne(planId), which
      // queries by plan_id only. Deriving patient_id from the `where` clause
      // (as this mock used to) produced undefined, because that column is
      // never part of the lookup. Return the persisted row instead.
      findOne: jest.fn(async ({ where }: any) => ({
        plan_id: where.plan_id,
        patient_id: 'p1',
        created_by_user_id: 'u1',
        active: true,
        frequency_type: SymptomFrequencyType.DAILY,
        items: [],
      })),
    };
    // ensureReminder() reads the plan's items to embed the symptom list into
    // the reminder metadata, so the repo needs `find` as well as `save`.
    const itemRepo = {
      save: jest.fn(async (v) => v),
      find: jest.fn(async () => [
        { symptom_id: 's1', symptom: { name: 'Headache' } },
      ]),
    };
    const linkRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: SymptomReminderLink) => value),
      save: jest.fn(async (v: SymptomReminderLink) => v),
    };
    const reminder = {
      createForActor: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
    };
    const dataSource = {
      createQueryRunner: () => ({
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          create: (Entity: any, value: any) => ({ ...value }),
          // createPlan() calls save(plan) with ONE argument for the plan and
          // save(SymptomPlanItem, items) with TWO for the items. The previous
          // single-shape mock silently dropped every plan field on the
          // one-argument call, so ensureReminder() received a plan with no
          // frequency_type. Both arities are honoured now.
          save: jest.fn(async (a: any, b?: any) =>
            b === undefined ? { plan_id: 'plan-1', ...a } : b,
          ),
        },
      }),
    };

    const service = new SymptomPlanService(
      planRepo as unknown as Repository<SymptomPlan>,
      itemRepo as unknown as Repository<SymptomPlanItem>,
      linkRepo as unknown as Repository<SymptomReminderLink>,
      dataSource as any,
      new SymptomSubjectService(),
      reminder as unknown as ReminderCoreService,
    );

    const result = await service.createPlan(actor, patient, {
      patient_id: 'p1',
      frequency_type: SymptomFrequencyType.DAILY,
      frequency_config: { reminder_times: ['08:00'] },
      start_date: '2026-08-24',
      end_date: '2026-09-24',
      symptoms: [{ symptom_id: 's1' }],
    });

    expect(result.patient_id).toBe('p1');
    expect(result.created_by_user_id).toBe('u1');
    expect(reminder.createForActor).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({
        patient_id: 'p1',
        created_by_user_id: 'u1',
        entity_type: 'symptom_plan',
        entity_id: 'plan-1',
        schedule_config: expect.objectContaining({
          type: 'daily',
          times: ['08:00'],
          start_at: '2026-08-24T00:00:00',
          end_at: '2026-09-24T23:59:59',
        }),
        metadata: expect.objectContaining({
          symptoms: [{ id: 's1', name: 'Headache' }],
        }),
      }),
    );
  });

  it('rejects ambiguous legacy profile_id', async () => {
    const dataSource = {
      createQueryRunner: () => ({
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          create: (_e: any, v: any) => v,
          save: jest.fn(async (v: any) => v),
        },
      }),
    };
    const service = new SymptomPlanService(
      {} as any,
      {} as any,
      {} as any,
      dataSource as any,
      new SymptomSubjectService(),
      { createForActor: jest.fn() } as any,
    );

    await expect(
      service.createPlan(actor, patient, {
        patient_id: 'p1',
        profile_id: 'wrong-profile',
        frequency_type: SymptomFrequencyType.DAILY,
        start_date: '2026-08-24',
        symptoms: [{ symptom_id: 's1' }],
      }),
    ).rejects.toThrow();
  });

  it('deactivate is idempotent for non-canonical schedules', async () => {
    const linkRepo = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    const planRepo = {
      findOne: jest.fn().mockResolvedValue({ plan_id: 'plan-1', active: true }),
      update: jest.fn(async () => ({ affected: 1 })),
    };
    const reminder = { cancelForActor: jest.fn() };
    const service = new SymptomPlanService(
      planRepo as any,
      {} as any,
      linkRepo as any,
      {} as any,
      new SymptomSubjectService(),
      reminder as any,
    );
    await service.deactivate(actor, 'plan-1');
    expect(reminder.cancelForActor).not.toHaveBeenCalled();
  });
});

describe('general mood check-in', () => {
  it('creates a plan without a fabricated symptom and preserves multiple interval times', async () => {
    const save = jest.fn(async (a: any, b?: any) =>
      b === undefined ? { plan_id: 'plan-general', ...a } : b,
    );
    const dataSource = {
      createQueryRunner: () => ({
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: { create: (_e: any, value: any) => value, save },
      }),
    };
    const planRepo = {
      findOne: jest.fn(async () => ({
        plan_id: 'plan-general',
        patient_id: 'p1',
        items: [],
      })),
    };
    const itemRepo = { find: jest.fn().mockResolvedValue([]) };
    const links = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((v: any) => v),
      save: jest.fn(async (v: any) => v),
    };
    const reminder = {
      createForActor: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
    };
    const service = new SymptomPlanService(
      planRepo as any,
      itemRepo as any,
      links as any,
      dataSource as any,
      new SymptomSubjectService(),
      reminder as any,
    );
    await service.createPlan(actor, patient, {
      frequency_type: SymptomFrequencyType.EVERY_X_DAYS,
      frequency_config: {
        schedule_version: 2,
        interval_days: 3,
        reminder_times: ['08:00', '20:00'],
      },
      start_date: '2026-11-01',
      symptoms: [],
    });
    const payload = reminder.createForActor.mock.calls[0][1];
    expect(payload.metadata.symptoms).toEqual([]);
    const result = ReminderScheduleUtil.generateOccurrences(
      payload.schedule_config,
      'UTC',
      new Date('2026-11-01T00:00:00Z'),
      new Date('2026-11-05T00:00:00Z'),
    );
    expect(result.map((v) => v.toISOString())).toEqual([
      '2026-11-01T08:00:00.000Z',
      '2026-11-01T20:00:00.000Z',
      '2026-11-04T08:00:00.000Z',
      '2026-11-04T20:00:00.000Z',
    ]);
  });
});
