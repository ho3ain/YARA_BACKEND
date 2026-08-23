import { Repository } from 'typeorm';
import { ActivityDailyStats } from '../../../entities/activity/activity-daily-stats.entity';
import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';
import { ActivityReminderLink } from '../../../entities/activity/activity-reminder-link.entity';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ActivityLogStatus } from '../enums/activity-log-status.enum';
import { ActivityAggregationService } from './activityAggregation.service';
import { ActivityStreakService } from './activityStreak.service';

const plan = { id: 'a1', active: true } as ActivityPlan;
const patient = { patient_id: 'p1', timezone: 'Asia/Tehran' } as Patient;

describe('Activity aggregation/streak projection', () => {
  it('deterministically rebuilds Stats from operational Logs', async () => {
    const existing = { id: 's1' } as ActivityDailyStats;
    const statsRepo = {
      findOne: jest.fn().mockResolvedValue(existing),
      create: jest.fn(),
      save: jest.fn((value: ActivityDailyStats) => Promise.resolve(value)),
    };
    const logs = [
      { value: 2, status: ActivityLogStatus.DONE },
      { value: 3, status: ActivityLogStatus.DONE },
      { value: null, status: ActivityLogStatus.SKIPPED },
      { value: null, status: ActivityLogStatus.MISSED },
    ] as ActivityLog[];
    const service = new ActivityAggregationService(
      statsRepo as unknown as Repository<ActivityDailyStats>,
      {} as Repository<ActivityPlan>,
      {
        find: jest.fn().mockResolvedValue(logs),
      } as unknown as Repository<ActivityLog>,
      {
        findOne: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
      } as unknown as Repository<ActivityReminderLink>,
      {
        count: jest.fn().mockResolvedValue(3),
      } as unknown as Repository<ReminderOccurrence>,
    );

    const first = await service.aggregate(plan, patient, '2026-08-23');
    const second = await service.aggregate(plan, patient, '2026-08-23');
    expect(first).toEqual(second);
    expect(first).toEqual(
      expect.objectContaining({
        total_value: 5,
        completion_count: 2,
        skipped_count: 1,
        missed_count: 1,
        expected_count: 3,
        completed: true,
        timezone: 'Asia/Tehran',
      }),
    );
    expect(statsRepo.create).not.toHaveBeenCalled();
  });

  it('counts one completed day per Stats row and breaks on missed/inactive', async () => {
    const statsRepo = {
      find: jest.fn().mockResolvedValue([
        { date: '2026-08-23', completed: true, missed_count: 0 },
        { date: '2026-08-22', completed: true, missed_count: 0 },
        { date: '2026-08-21', completed: false, missed_count: 1 },
      ]),
    };
    const planRepo = { findOne: jest.fn().mockResolvedValue(plan) };
    const service = new ActivityStreakService(
      statsRepo as unknown as Repository<ActivityDailyStats>,
      planRepo as unknown as Repository<ActivityPlan>,
    );
    await expect(service.calculateStreak('a1')).resolves.toBe(2);
    planRepo.findOne.mockResolvedValue({ ...plan, active: false });
    await expect(service.calculateStreak('a1')).resolves.toBe(0);
  });
});
