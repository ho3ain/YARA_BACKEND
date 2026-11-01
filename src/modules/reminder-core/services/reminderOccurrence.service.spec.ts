import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { ReminderScheduleType } from '../contracts/reminder-schedule.contract';
import { ReminderOccurrenceStatus } from '../enums/reminder-occurrence-status.enum';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderOccurrenceService } from './reminderOccurrence.service';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };
const reminder = {
  reminder_id: 'r1',
  patient_id: 'p1',
  created_by_user_id: 'u1',
  user_id: null,
  entity_type: 'medication',
  entity_id: '11111111-1111-4111-8111-111111111111',
  schedule_config: {
    type: ReminderScheduleType.ONCE_DAILY,
    start_at: '2026-08-23T00:00:00Z',
    times: ['08:00:00'],
  },
  timezone: 'UTC',
  status: ReminderStatus.ACTIVE,
} as Reminder;

function setup(occurrence?: ReminderOccurrence) {
  const execute = jest.fn().mockResolvedValue({ identifiers: [{}] });
  const query = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    orIgnore: jest.fn().mockReturnThis(),
    execute,
  };
  const occurrenceRepo = {
    createQueryBuilder: jest.fn().mockReturnValue(query),
    findOne: jest.fn().mockResolvedValue(occurrence ?? null),
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn((value: ReminderOccurrence) => Promise.resolve(value)),
    update: jest.fn(
      (_criteria: unknown, changes: Partial<ReminderOccurrence>) => {
        if (occurrence) Object.assign(occurrence, changes);
        return Promise.resolve({ affected: 1 });
      },
    ),
    create: jest.fn((value: ReminderOccurrence) => value),
  };
  const patientAccess = {
    resolvePatientForActor: jest.fn().mockResolvedValue({
      patient_id: 'p1',
      timezone: 'UTC',
    }),
  };
  const dataSource = { transaction: jest.fn() };
  const service = new ReminderOccurrenceService(
    occurrenceRepo as unknown as Repository<ReminderOccurrence>,
    {
      find: jest.fn().mockResolvedValue([reminder]),
    } as unknown as Repository<Reminder>,
    patientAccess as unknown as PatientAccessService,
    dataSource as unknown as DataSource,
  );
  return {
    service,
    occurrenceRepo,
    patientAccess,
    query,
    execute,
    dataSource,
  };
}

describe('ReminderOccurrenceService', () => {
  it('generates persistent Today occurrences idempotently', async () => {
    const { service, query } = setup();
    await expect(
      service.generateRange(
        reminder,
        new Date('2026-08-23T00:00:00Z'),
        new Date('2026-08-23T23:59:59Z'),
      ),
    ).resolves.toBe(1);
    expect(query.orIgnore).toHaveBeenCalled();
    expect(query.values).toHaveBeenCalledWith([
      expect.objectContaining({
        patient_id: 'p1',
        reminder_id: 'r1',
        status: ReminderOccurrenceStatus.DUE,
      }),
    ]);
  });

  it('propagates PATIENT_PROFILE_REQUIRED before querying Today occurrences', async () => {
    const { service, occurrenceRepo, patientAccess } = setup();
    const missingProfile = new NotFoundException({
      error_code: 'PATIENT_PROFILE_REQUIRED',
      message: 'Self patient profile not found',
    });
    patientAccess.resolvePatientForActor.mockRejectedValue(missingProfile);

    await expect(
      service.getTodayForActor(actor, undefined, '2026-10-28'),
    ).rejects.toBe(missingProfile);
    expect(occurrenceRepo.find).not.toHaveBeenCalled();
  });

  it('completes a due occurrence without changing Reminder lifecycle', async () => {
    const occurrence = {
      occurrence_id: 'o1',
      reminder_id: 'r1',
      patient_id: 'p1',
      due_at: new Date(),
      status: ReminderOccurrenceStatus.DUE,
      reminder,
    } as ReminderOccurrence;
    const { service } = setup(occurrence);
    const result = await service.applyAction(
      actor,
      'o1',
      ReminderOccurrenceStatus.COMPLETED,
    );

    expect(result.status).toBe(ReminderOccurrenceStatus.COMPLETED);
    expect(reminder.status).toBe(ReminderStatus.ACTIVE);
    expect(result.actioned_by_user_id).toBe('u1');
  });

  it.each([
    ReminderOccurrenceStatus.COMPLETED,
    ReminderOccurrenceStatus.SKIPPED,
    ReminderOccurrenceStatus.MISSED,
  ])('makes repeated %s action idempotent', async (status) => {
    const occurrence = {
      occurrence_id: 'o1',
      reminder_id: 'r1',
      patient_id: 'p1',
      due_at: new Date(),
      status,
      reminder,
    } as ReminderOccurrence;
    const { service, occurrenceRepo } = setup(occurrence);

    await expect(service.applyAction(actor, 'o1', status)).resolves.toBe(
      occurrence,
    );
    expect(occurrenceRepo.save).not.toHaveBeenCalled();
  });

  it('rejects conflicting historical action transitions', async () => {
    const occurrence = {
      occurrence_id: 'o1',
      reminder_id: 'r1',
      patient_id: 'p1',
      due_at: new Date(),
      status: ReminderOccurrenceStatus.COMPLETED,
      reminder,
    } as ReminderOccurrence;
    const { service } = setup(occurrence);

    await expect(
      service.applyAction(actor, 'o1', ReminderOccurrenceStatus.SKIPPED),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects a competing terminal action after the state changed', async () => {
    const occurrence = {
      occurrence_id: 'o1',
      patient_id: 'p1',
      status: ReminderOccurrenceStatus.DUE,
    } as ReminderOccurrence;
    const { service, occurrenceRepo } = setup(occurrence);
    occurrenceRepo.update.mockImplementationOnce(() => {
      occurrence.status = ReminderOccurrenceStatus.SKIPPED;
      return Promise.resolve({ affected: 0 });
    });
    await expect(
      service.applyAction(actor, 'o1', ReminderOccurrenceStatus.COMPLETED),
    ).rejects.toThrow(ConflictException);
    expect(occurrence.status).toBe(ReminderOccurrenceStatus.SKIPPED);
  });

  it('does not write an occurrence update when it was completed concurrently', async () => {
    const occurrence = {
      occurrence_id: 'o1',
      patient_id: 'p1',
      status: ReminderOccurrenceStatus.DUE,
    } as ReminderOccurrence;
    const { service, occurrenceRepo } = setup(occurrence);
    occurrenceRepo.update.mockImplementationOnce(() => {
      occurrence.status = ReminderOccurrenceStatus.COMPLETED;
      return Promise.resolve({ affected: 0 });
    });
    await expect(
      service.updateOccurrenceForActor(actor, 'o1', { note: 'late' }),
    ).rejects.toThrow(ConflictException);
    expect(occurrence.note).toBeUndefined();
  });

  it('cancels only future due occurrences', async () => {
    const { service, occurrenceRepo } = setup();
    await service.cancelFuture('r1', new Date('2026-08-23T12:00:00Z'));
    expect(occurrenceRepo.update).toHaveBeenCalledWith(
      expect.objectContaining({
        reminder_id: 'r1',
        status: ReminderOccurrenceStatus.DUE,
      }),
      { status: ReminderOccurrenceStatus.CANCELLED },
    );
  });

  it('keeps an occurrence due exactly at the boundary on the old schedule (strictly-greater cutoff)', async () => {
    // The effective boundary is exclusive on the new-schedule side: an
    // occurrence due exactly at the resync instant belongs to the
    // outgoing schedule and must not be cancelled. This mirrors the
    // app, where the new version owns instants strictly after the edit.
    const { service, occurrenceRepo } = setup();
    const boundary = new Date('2026-08-23T12:00:00Z');
    await service.cancelFuture('r1', boundary);
    const criteria = occurrenceRepo.update.mock.calls[0][0] as {
      due_at: { type: string; value: Date };
    };
    expect(criteria.due_at.type).toBe('moreThan');
    expect(new Date(criteria.due_at.value).getTime()).toBe(boundary.getTime());
  });

  /**
   * claimDue() stamps the claimed rows with a fresh `claim_token` inside the
   * transaction, then re-reads them as hydrated TypeORM entities via
   * `manager.getRepository(...)`. The transaction mock used to supply only
   * `query`, so the second step threw "manager.getRepository is not a function"
   * and the atomicity of the claim was never actually asserted. Both halves are
   * mocked now, and the token correlation between them is pinned — that
   * correlation is what stops two workers claiming the same occurrence.
   */
  it('claims due occurrences atomically with row locking', async () => {
    const { service, dataSource } = setup();
    const claimedOccurrence = { occurrence_id: 'o-claim' };
    const query = jest.fn().mockResolvedValue([{ occurrence_id: 'o-claim' }]);
    const find = jest.fn().mockResolvedValue([claimedOccurrence]);
    const getRepository = jest.fn().mockReturnValue({ find });
    dataSource.transaction.mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
      (callback) => callback({ query, getRepository }),
    );

    await expect(service.claimDue(1)).resolves.toEqual([claimedOccurrence]);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('FOR UPDATE SKIP LOCKED'),
      expect.arrayContaining([ReminderOccurrenceStatus.DUE, 1]),
    );

    // The claim token written by the UPDATE is the same one used to read back.
    const calls = query.mock.calls as unknown as Array<[string, unknown[]]>;
    const claimToken = calls[0][1][2];
    expect(typeof claimToken).toBe('string');
    expect(String(claimToken).length).toBeGreaterThan(0);
    expect(getRepository).toHaveBeenCalledWith(ReminderOccurrence);
    expect(find).toHaveBeenCalledWith({ where: { claim_token: claimToken } });
  });

  it('returns an empty claim without re-reading when nothing is due', async () => {
    const { service, dataSource } = setup();
    const query = jest.fn().mockResolvedValue([]);
    const getRepository = jest.fn();
    dataSource.transaction.mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
      (callback) => callback({ query, getRepository }),
    );

    await expect(service.claimDue(5)).resolves.toEqual([]);
    expect(getRepository).not.toHaveBeenCalled();
  });
});
