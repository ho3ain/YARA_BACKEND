import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { ReminderEntityType } from '../enums/reminder-entity-type.enum';
import { ReminderOccurrenceStatus } from '../enums/reminder-occurrence-status.enum';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderOccurrenceService } from './reminderOccurrence.service';

const actor: AuthenticatedUser = {
  sub: 'u1',
  user_id: 'u1',
  role: UserRole.PATIENT,
};
const reminder = {
  reminder_id: 'r1',
  patient_id: 'p1',
  entity_type: ReminderEntityType.MEDICATION_PLAN,
  entity_id: '11111111-1111-4111-8111-111111111111',
  timezone: null,
  schedule_config: {
    type: 'ONCE_DAILY',
    start_at: '2026-05-01',
    times: ['08:00:00'],
  },
  status: ReminderStatus.ACTIVE,
} as unknown as Reminder;

function setup(
  options: {
    occurrence?: Partial<ReminderOccurrence>;
    queries?: (sql: string) => Record<string, unknown>[];
    findResult?: unknown[];
  } = {},
) {
  let insertValues: Record<string, unknown>[] = [];
  const insertQuery: {
    into: jest.Mock;
    values: jest.Mock;
    orIgnore: jest.Mock;
    execute: jest.Mock;
  } = {
    into: jest.fn().mockReturnThis(),
    values: jest.fn((values: Record<string, unknown>[]) => {
      insertValues = values;
      return insertQuery;
    }),
    orIgnore: jest.fn().mockReturnThis(),
    execute: jest
      .fn()
      .mockResolvedValue({ identifiers: insertValues.map(() => ({})) }),
  };
  const query = {
    insert: jest.fn().mockReturnValue(insertQuery),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(options.findResult ?? []),
  };
  const occurrence: Partial<ReminderOccurrence> = {
    occurrence_id: 'occ-1',
    patient_id: 'p1',
    status: ReminderOccurrenceStatus.DUE,
    due_at: new Date('2026-05-11T05:00:00Z'),
    override_time: null,
    actioned_at: null,
    actioned_by_user_id: null,
    action_reason: null,
    reminder,
    ...options.occurrence,
  };
  const occurrenceRepo = {
    createQueryBuilder: jest.fn().mockReturnValue(query),
    findOne: jest.fn().mockResolvedValue(occurrence),
    update: jest.fn(
      (_criteria: unknown, changes: Partial<ReminderOccurrence>) => {
        Object.assign(occurrence, changes);
        return Promise.resolve({ affected: 1 });
      },
    ),
    find: jest.fn().mockResolvedValue([]),
  };
  const patientAccess = {
    resolvePatientForActor: jest.fn().mockResolvedValue({
      patient_id: 'p1',
      timezone: 'Asia/Tehran',
    }),
  };
  const queryMock = jest.fn((sql: string) =>
    Promise.resolve(options.queries ? options.queries(sql) : []),
  );
  const dataSource = { query: queryMock };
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
    query,
    dataSource,
    queryMock,
    occurrence,
    insertQuery,
  };
}

describe('Today ↔ Progress backend bridge', () => {
  it('selects occurrences by effective time (override_time when present)', async () => {
    const { service, query } = setup({
      findResult: [{ occurrence_id: 'occ-1' }],
    });
    const result = await service.getTodayForActor(actor, 'p1', '2026-05-11');
    const andWhereCalls = query.andWhere.mock.calls as unknown[][];
    const andWhereArgs: unknown[] = andWhereCalls[0];
    const from = (andWhereArgs[1] as { from: unknown }).from;
    const to = (andWhereArgs[1] as { to: unknown }).to;
    expect(String(andWhereArgs[0])).toContain(
      'COALESCE(o.override_time, o.due_at)',
    );
    expect(from).toBeInstanceOf(Date);
    expect(to).toBeInstanceOf(Date);
    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(1);
  });

  it('generates occurrences using the subject default timezone when reminder timezone is absent', async () => {
    const { service, insertQuery } = setup();
    await service.generateRange(
      reminder,
      new Date('2026-05-11T00:00:00Z'),
      new Date('2026-05-11T20:00:00Z'),
    );
    // One occurrence generated for 2026-05-11 08:00 Tehran (= 04:30 UTC).
    expect(insertQuery.values).toHaveBeenCalledWith([
      expect.objectContaining({ due_at: new Date('2026-05-11T04:30:00.000Z') }),
    ]);
  });

  it('writes intake log and projects adherence when a medication dose is completed', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-11T05:05:00Z'));
    const { service, queryMock } = setup({
      queries: (sql) => {
        if (
          sql.includes('medication.medication_adherence') &&
          sql.includes('SELECT')
        )
          return [
            { adherence_id: 'adh-1', expected_at: '2026-05-11T05:00:00.000Z' },
          ];
        if (
          sql.includes('medication.medication_inventory') &&
          sql.includes('SELECT')
        )
          return [{ inventory_id: 'inv-1', remaining_count: 10 }];
        if (sql.includes('medication.medication_plans'))
          return [{ patient_medication_id: 'pm-1' }];
        return [];
      },
    });

    const result = await service.applyAction(
      actor,
      'occ-1',
      ReminderOccurrenceStatus.COMPLETED,
    );
    expect(result.status).toBe(ReminderOccurrenceStatus.COMPLETED);

    const sqls = queryMock.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(
      sqls.some((sql) =>
        sql.includes('INSERT INTO medication.medication_intake_logs'),
      ),
    ).toBe(true);
    expect(
      sqls.some((sql) =>
        sql.includes('UPDATE medication.medication_adherence'),
      ),
    ).toBe(true);
    const adherenceUpdate: unknown[] | undefined = queryMock.mock.calls.find(
      (c: unknown[]) =>
        String(c[0]).includes('UPDATE medication.medication_adherence'),
    );
    expect(adherenceUpdate?.[1]).toEqual([
      'taken',
      new Date('2026-05-11T05:05:00Z'),
      'adh-1',
    ]);
    jest.useRealTimers();
  });

  it('reverts a finalized occurrence and compensates inventory + intake + adherence on undo', async () => {
    const { service, queryMock, occurrence } = setup({
      occurrence: {
        status: ReminderOccurrenceStatus.COMPLETED,
        actioned_at: new Date('2026-05-11T05:05:00Z'),
        actioned_by_user_id: 'u1',
      },
      queries: (sql) => {
        if (
          sql.includes('medication_inventory_events') &&
          sql.includes('SELECT')
        )
          return [
            {
              inventory_id: 'inv-1',
              patient_medication_id: 'pm-1',
              quantity_delta: -1,
            },
          ];
        if (sql.includes('medication.medication_plans'))
          return [{ patient_medication_id: 'pm-1' }];
        if (
          sql.includes('medication.medication_adherence') &&
          sql.includes('SELECT')
        )
          return [
            { adherence_id: 'adh-1', expected_at: '2026-05-11T05:00:00.000Z' },
          ];
        return [];
      },
    });

    const fresh = await service.undoOccurrenceForActor(actor, 'occ-1');
    expect(fresh.status).toBe(ReminderOccurrenceStatus.DUE);
    expect(fresh.actioned_at).toBeNull();
    expect(occurrence.actioned_by_user_id).toBeNull();

    const sqls = queryMock.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(
      sqls.some((sql) =>
        sql.includes('remaining_count = remaining_count + $1'),
      ),
    ).toBe(true);
    expect(sqls.some((sql) => sql.includes("'CONSUMPTION_REVERSAL'"))).toBe(
      true,
    );
    expect(
      sqls.some((sql) =>
        sql.includes('DELETE FROM medication.medication_intake_logs'),
      ),
    ).toBe(true);
    expect(
      sqls.some((sql) =>
        sql.includes("SET status = 'pending', taken_at = NULL"),
      ),
    ).toBe(true);
  });

  it('rejects undo on an occurrence that is already DUE', async () => {
    const { service } = setup({
      occurrence: { status: ReminderOccurrenceStatus.DUE },
    });
    (
      service as unknown as { occurrenceRepo: { update: unknown } }
    ).occurrenceRepo.update = jest.fn().mockResolvedValue({ affected: 0 });
    await expect(
      service.undoOccurrenceForActor(actor, 'occ-1'),
    ).rejects.toThrow(ConflictException);
  });

  it('throws NotFound for a missing occurrence on undo', async () => {
    const { service, occurrenceRepo } = setup();
    occurrenceRepo.findOne.mockResolvedValue(null);
    await expect(
      service.undoOccurrenceForActor(actor, 'occ-1'),
    ).rejects.toThrow(NotFoundException);
  });

  it('projects the nearest adherence slot even when a dose is completed more than 2 hours late', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-11T10:30:00Z'));
    const { service, queryMock } = setup({
      occurrence: {
        due_at: new Date('2026-05-11T05:00:00Z'),
        actioned_at: new Date('2026-05-11T10:30:00Z'),
      },
      queries: (sql) => {
        if (
          sql.includes('medication.medication_adherence') &&
          sql.includes('SELECT')
        )
          return [
            { adherence_id: 'adh-1', expected_at: '2026-05-11T05:00:00.000Z' },
          ];
        if (sql.includes('medication.medication_plans'))
          return [{ patient_medication_id: 'pm-1' }];
        return [];
      },
    });

    await service.applyAction(
      actor,
      'occ-1',
      ReminderOccurrenceStatus.COMPLETED,
    );

    const calls: unknown[][] = queryMock.mock.calls;
    const selectCall = calls.find(
      (c: unknown[]) =>
        String(c[0]).includes('SELECT adherence_id') &&
        String(c[0]).includes('medication.medication_adherence'),
    );
    expect(selectCall).toBeDefined();
    // Anchor is min(actioned_at, due_at) = due_at; adherence is found and
    // projected as late with the real taken_at timestamp.
    expect(selectCall?.[1]).toEqual([
      'pm-1',
      '11111111-1111-4111-8111-111111111111',
      new Date('2026-05-11T05:00:00Z'),
    ]);
    const intakeCall = calls.find((c: unknown[]) =>
      String(c[0]).includes('INSERT INTO medication.medication_intake_logs'),
    );
    expect(intakeCall?.[1]).toEqual(
      expect.arrayContaining([
        'pm-1',
        'patient',
        new Date('2026-05-11T10:30:00Z'),
        new Date('2026-05-11T05:00:00.000Z'),
      ]),
    );
    const adherenceUpdate = calls.find((c: unknown[]) =>
      String(c[0]).includes('UPDATE medication.medication_adherence'),
    );
    expect(adherenceUpdate?.[1]).toEqual([
      'late',
      new Date('2026-05-11T10:30:00Z'),
      'adh-1',
    ]);
    jest.useRealTimers();
  });
});

describe('Today medication presentation hydration', () => {
  it('attaches the user-recorded medication name and chosen appearance to every occurrence', async () => {
    const planId = '11111111-1111-4111-8111-111111111111';
    const { service, queryMock } = setup({
      findResult: [
        { occurrence_id: 'occ-1', reminder: { ...reminder } },
        { occurrence_id: 'occ-2', reminder: { ...reminder } },
      ],
      queries: (sql) =>
        String(sql).includes('FROM medication.medication_plans')
          ? [
              {
                plan_id: planId,
                patient_medication_id: 'pm-1',
                custom_name: 'متفورمین ۵۰۰',
                appearance_icon: 'pill',
                appearance_color: 'mint',
                medication_name: 'Metformin',
                dosage_form: 'tablet',
              },
            ]
          : [],
    });
    const result = await service.getTodayForActor(actor, 'p1', '2026-05-11');
    expect(result).toHaveLength(2);
    expect(result[0].reminder?.metadata?.medication_name).toBe('متفورمین ۵۰۰');
    expect(result[0].reminder?.metadata?.appearance_icon).toBe('pill');
    expect(result[0].reminder?.metadata?.appearance_color).toBe('mint');
    expect(result[0].reminder?.entity?.custom_name).toBe('متفورمین ۵۰۰');
    expect(result[1].reminder?.metadata?.patient_medication_id).toBe('pm-1');
    expect(
      queryMock.mock.calls.some((c: unknown[]) =>
        String(c[0]).includes('FROM medication.medication_plans'),
      ),
    ).toBe(true);
    expect(
      (result[0].reminder as unknown as { patient_medication?: { custom_name?: string } })
        .patient_medication?.custom_name,
    ).toBe('متفورمین ۵۰۰');
  });

  it('hydrates legacy rows stored as entity_type medication with a patient_medication_id entity', async () => {
    const pmId = '22222222-2222-4222-8222-222222222222';
    const legacyReminder = {
      ...reminder,
      entity_type: ReminderEntityType.MEDICATION,
      entity_id: pmId,
    } as unknown as Reminder;
    const { service } = setup({
      findResult: [
        { occurrence_id: 'occ-legacy', reminder: { ...legacyReminder } },
      ],
      queries: (sql) =>
        String(sql).includes('FROM medication.medication_plans')
          ? [
              {
                plan_id: '33333333-3333-4333-8333-333333333333',
                patient_medication_id: pmId,
                custom_name: 'لوزارتان شبانه',
                appearance_icon: 'pill',
                appearance_color: 'sky',
                medication_name: 'Losartan',
                generic_name: 'Losartan',
                dosage_form: 'tablet',
              },
            ]
          : [],
    });
    const result = await service.getTodayForActor(actor, 'p1', '2026-05-11');
    expect(result[0].reminder?.metadata?.medication_name).toBe('لوزارتان شبانه');
    expect(result[0].reminder?.metadata?.patient_medication_id).toBe(pmId);
    expect(result[0].reminder?.entity?.custom_name).toBe('لوزارتان شبانه');
  });
});
