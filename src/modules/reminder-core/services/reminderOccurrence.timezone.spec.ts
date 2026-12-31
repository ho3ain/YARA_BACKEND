import { DataSource, Repository } from 'typeorm';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { ReminderOccurrenceStatus } from '../enums/reminder-occurrence-status.enum';
import { ReminderOccurrenceService } from './reminderOccurrence.service';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };

function setup(occurrences: Partial<ReminderOccurrence>[], timezone = 'Asia/Tehran') {
  const query = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(occurrences as ReminderOccurrence[]),
  };
  const occurrenceRepo = {
    createQueryBuilder: jest.fn().mockReturnValue(query),
  };
  const patientAccess = {
    resolvePatientForActor: jest.fn().mockResolvedValue({
      patient_id: 'p1',
      timezone,
    }),
  };
  const service = new ReminderOccurrenceService(
    occurrenceRepo as unknown as Repository<ReminderOccurrence>,
    {} as unknown as Repository<Reminder>,
    patientAccess as unknown as PatientAccessService,
    {} as unknown as DataSource,
  );
  return { service, query };
}

function occurrence(dueAt: string, status: ReminderOccurrenceStatus) {
  return { due_at: new Date(dueAt), status };
}

describe('ReminderOccurrenceService patient-local day bucketing', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-12T10:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('buckets performance by patient-local day, not UTC date', async () => {
    // 20:30 UTC on May 10 is 00:00 on May 11 in Asia/Tehran (+03:30).
    const { service } = setup([
      occurrence('2026-05-10T20:30:00Z', ReminderOccurrenceStatus.COMPLETED),
    ]);

    const result = await service.getPerformanceForActor(actor, 'p1');
    expect(result).toEqual([
      {
        date: '2026-05-11',
        total: 1,
        completed: 1,
        skipped: 0,
        missed: 0,
        pending: 0,
        completionRate: 100,
      },
    ]);
  });

  it('computes the current streak from consecutive patient-local days', async () => {
    // Two completed doses at Tehran midnight on May 10 and May 11.
    const { service } = setup([
      occurrence('2026-05-10T20:30:00Z', ReminderOccurrenceStatus.COMPLETED),
      occurrence('2026-05-09T20:30:00Z', ReminderOccurrenceStatus.COMPLETED),
    ]);

    await expect(service.getStreakForActor(actor, 'p1')).resolves.toEqual({
      currentStreak: 2,
      longestStreak: 2,
    });
  });

  it('does not treat a calendar-day gap as a continuous streak', async () => {
    const { service } = setup([
      occurrence('2026-05-10T20:30:00Z', ReminderOccurrenceStatus.COMPLETED), // local May 11 (yesterday)
      occurrence('2026-05-08T20:30:00Z', ReminderOccurrenceStatus.COMPLETED), // local May 9
      occurrence('2026-05-07T20:30:00Z', ReminderOccurrenceStatus.COMPLETED), // local May 8
      // No occurrences on local May 10: yesterday's streak is only 1 day.
    ]);

    await expect(service.getStreakForActor(actor, 'p1')).resolves.toEqual({
      currentStreak: 1,
      longestStreak: 2,
    });
  });

  it('treats a skipped dose as breaking an otherwise completed day', async () => {
    const { service } = setup([
      occurrence('2026-05-10T20:30:00Z', ReminderOccurrenceStatus.COMPLETED),
      occurrence('2026-05-09T20:30:00Z', ReminderOccurrenceStatus.COMPLETED),
      occurrence('2026-05-09T21:00:00Z', ReminderOccurrenceStatus.SKIPPED),
    ]);

    const streak = await service.getStreakForActor(actor, 'p1');
    expect(streak.currentStreak).toBe(1);
  });
});
