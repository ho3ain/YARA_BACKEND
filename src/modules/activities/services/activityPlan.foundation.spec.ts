import { ReminderScheduleUtil } from '../../reminder-core/utils/reminderSchedule.util';
import { Repository } from 'typeorm';
import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';
import { ActivityReminderLink } from '../../../entities/activity/activity-reminder-link.entity';
import { ActivityTemplate } from '../../../entities/activity/activity-template.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';
import { ActivityPlanService } from './activityPlan.service';
import { ActivitySubjectService } from './activitySubject.service';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };
const patient = { patient_id: 'p1', timezone: 'UTC' } as Patient;

describe('ActivityPlanService canonical reminder integration', () => {
  it('persists Patient/Actor and creates one canonical Reminder/Link', async () => {
    const planRepo = {
      create: jest.fn((value: ActivityPlan) => value),
      save: jest.fn((value: ActivityPlan) =>
        Promise.resolve({ ...value, id: 'a1' }),
      ),
    };
    const linkRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: ActivityReminderLink) => value),
      save: jest.fn((value: ActivityReminderLink) => Promise.resolve(value)),
    };
    const reminder = {
      createForActor: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
    };
    const service = new ActivityPlanService(
      planRepo as unknown as Repository<ActivityPlan>,
      linkRepo as unknown as Repository<ActivityReminderLink>,
      // ensureReminder() reads the template to embed offline metadata
      // (title / metric_type / unit) into the reminder's schedule_config.
      {
        exist: jest.fn().mockResolvedValue(true),
        findOne: jest.fn().mockResolvedValue({
          id: 't1',
          name: 'Daily walk',
          metric_type: 'completion',
          default_unit: 'min',
        }),
      } as unknown as Repository<ActivityTemplate>,
      reminder as unknown as ReminderCoreService,
      new ActivitySubjectService(),
    );

    const result = await service.createPlan(actor, patient, {
      patient_id: 'p1',
      template_id: 't1',
      frequency_type: ActivityFrequencyType.DAILY,
      frequency_config: { reminder_times: ['08:00', '20:00'] },
      start_date: '2026-09-10',
    });

    expect(result.patient_id).toBe('p1');
    expect(result.created_by_user_id).toBe('u1');
    expect(result).toEqual(
      expect.objectContaining({ start_date: '2026-09-10' }),
    );
    expect(reminder.createForActor).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({
        patient_id: 'p1',
        entity_type: 'activity_plan',
        schedule_config: {
          type: 'daily',
          times: ['08:00', '20:00'],
          start_at: '2026-09-10T00:00:00',
        },
        metadata: {
          title: 'Daily walk',
          metric_type: 'completion',
          unit: 'min',
          template_id: 't1',
        },
      }),
    );
    expect(linkRepo.save).toHaveBeenCalledTimes(1);
  });
  it('creates a named custom activity and stores presentation metadata outside the schedule', async () => {
    const plans = {
      create: jest.fn((v: ActivityPlan) => v),
      save: jest.fn((v: ActivityPlan) => Promise.resolve({ ...v, id: 'a1' })),
    };
    const links = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((v: ActivityReminderLink) => v),
      save: jest.fn(),
    };
    const reminder = {
      createForActor: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
    };
    const service = new ActivityPlanService(
      plans as unknown as Repository<ActivityPlan>,
      links as unknown as Repository<ActivityReminderLink>,
      {} as Repository<ActivityTemplate>,
      reminder as unknown as ReminderCoreService,
      new ActivitySubjectService(),
    );
    await service.createPlan(actor, patient, {
      custom_name: '  حرکت دلخواه  ',
      frequency_type: ActivityFrequencyType.DAILY,
      frequency_config: { reminder_times: ['09:00'] },
    });
    expect(reminder.createForActor).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({
        metadata: { title: 'حرکت دلخواه', metric_type: 'completion' },
        schedule_config: expect.not.objectContaining({
          metadata: expect.anything(),
        }),
      }),
    );
  });
  it('rejects unnamed activities and malformed schedules before saving', async () => {
    const plans = { create: jest.fn((v: ActivityPlan) => v), save: jest.fn() };
    const service = new ActivityPlanService(
      plans as unknown as Repository<ActivityPlan>,
      {} as Repository<ActivityReminderLink>,
      {} as Repository<ActivityTemplate>,
      {} as ReminderCoreService,
      new ActivitySubjectService(),
    );
    await expect(
      service.createPlan(actor, patient, {
        custom_name: '   ',
        frequency_type: ActivityFrequencyType.DAILY,
      }),
    ).rejects.toThrow();
    await expect(
      service.createPlan(actor, patient, {
        custom_name: 'ورزش',
        frequency_type: ActivityFrequencyType.DAILY,
        frequency_config: { reminder_times: ['99:00'] },
      }),
    ).rejects.toThrow();
    expect(plans.save).not.toHaveBeenCalled();
  });
  it('rejects an invalid edit before saving while allowing a plan to be paused', async () => {
    const base = Object.assign(new ActivityPlan(), {
      id: 'a1',
      patient_id: 'p1',
      active: true,
      frequency_type: ActivityFrequencyType.DAILY,
      frequency_config: { reminder_times: ['08:00'] },
    });
    const plans = {
      findOne: jest.fn(() => Promise.resolve({ ...base })),
      save: jest.fn((v: ActivityPlan) => Promise.resolve(v)),
    };
    const links = {
      findOne: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
    };
    const reminder = { pauseForActor: jest.fn(), updateForActor: jest.fn() };
    const service = new ActivityPlanService(
      plans as unknown as Repository<ActivityPlan>,
      links as unknown as Repository<ActivityReminderLink>,
      {} as Repository<ActivityTemplate>,
      reminder as unknown as ReminderCoreService,
      new ActivitySubjectService(),
    );
    await expect(
      service.updatePlan(actor, patient, 'a1', {
        frequency_config: { reminder_times: ['99:99'] },
      }),
    ).rejects.toThrow();
    expect(plans.save).not.toHaveBeenCalled();
    expect(reminder.updateForActor).not.toHaveBeenCalled();
    await service.updatePlan(actor, patient, 'a1', { active: false });
    expect(reminder.pauseForActor).toHaveBeenCalledWith(actor, 'r1');
  });
});

describe('activity interval days v2', () => {
  it('retains all times across interval days in the actual occurrence engine', async () => {
    const plans = {
      create: jest.fn((v: any) => v),
      save: jest.fn(async (v: any) => ({ ...v, id: 'a1' })),
    };
    const links = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((v: any) => v),
      save: jest.fn(async (v: any) => v),
    };
    const reminder = {
      createForActor: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
    };
    const service = new ActivityPlanService(
      plans as any,
      links as any,
      {} as any,
      reminder as any,
      new ActivitySubjectService(),
    );
    await service.createPlan(actor, patient, {
      custom_name: 'پیاده‌روی',
      start_date: '2026-11-01',
      frequency_type: ActivityFrequencyType.EVERY_X_DAYS,
      frequency_config: {
        schedule_version: 2,
        interval_days: 3,
        reminder_times: ['08:00', '20:00'],
      },
    });
    const schedule = reminder.createForActor.mock.calls[0][1].schedule_config;
    const result = ReminderScheduleUtil.generateOccurrences(
      schedule,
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
