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
        Promise.resolve({ id: 'a1', ...value }),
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
          // ensureReminder() embeds the template's display metadata so the
          // client can render the reminder offline without a follow-up fetch.
          metadata: {
            title: 'Daily walk',
            metric_type: 'completion',
            unit: 'min',
            template_id: 't1',
          },
        },
      }),
    );
    expect(linkRepo.save).toHaveBeenCalledTimes(1);
  });
});
