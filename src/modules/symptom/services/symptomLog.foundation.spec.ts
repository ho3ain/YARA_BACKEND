import { AuditService } from '../../audit/services/audit.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';

import { Symptom } from '../../../entities/symptom/symptom.entity';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import {
  SymptomFrequencyType,
  SymptomPlan,
} from '../../../entities/symptom/symptomPlan.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { SymptomLogService } from './symptomLog.service';
import { SymptomSubjectService } from './symptomSubject.service';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };

function makePatient(timezone = 'UTC'): Patient {
  return {
    patient_id: 'p1',
    user_id: 'u1',
    timezone,
  } as unknown as Patient;
}

interface HarnessOptions {
  planPatientId?: string;
  knownSymptomIds?: string[];
}

function makeHarness(options: HarnessOptions = {}) {
  const knownSymptomIds = new Set(options.knownSymptomIds ?? ['s1', 's2']);
  const idempotencyRecords = new Map<string, any>();
  let savedLog: any = null;
  let savedItems: any[] = [];

  const queryRunner = {
    connect: jest.fn(async () => undefined),
    startTransaction: jest.fn(async () => undefined),
    commitTransaction: jest.fn(async () => undefined),
    rollbackTransaction: jest.fn(async () => undefined),
    release: jest.fn(async () => undefined),
    manager: {
      create: jest.fn((_entity: any, value: any) => value),
      save: jest.fn(async (...args: any[]) => {
        if (args.length === 1) {
          savedLog = { log_id: 'log-1', ...args[0] };
          savedItems = [];
          return savedLog;
        }
        savedItems = args[1];
        return args[1];
      }),
      insert: jest.fn(async (_entity: any, value: any) => {
        idempotencyRecords.set(value.key, { ...value });
        return {};
      }),
    },
  };

  const planRepo = {
    findOne: jest.fn(async () => ({
      plan_id: 'plan-1',
      patient_id: options.planPatientId ?? 'p1',
      active: true,
      frequency_type: SymptomFrequencyType.DAILY,
    })),
  };
  const logRepo = {
    findOne: jest.fn(async () =>
      savedLog
        ? {
            ...savedLog,
            items: savedItems.map((item) => ({
              ...item,
              symptom: { id: item.symptom_id, name: item.symptom_id },
            })),
          }
        : null,
    ),
    find: jest.fn(async () => []),
  };
  const symptomRepo = {
    find: jest.fn(async (query: any) => {
      const requestedIds: string[] = query.where.id.value;
      return requestedIds
        .filter((id) => knownSymptomIds.has(id))
        .map((id) => ({ id }));
    }),
  };
  const dataSource = {
    createQueryRunner: jest.fn(() => queryRunner),
    transaction: jest.fn(
      (callback: (manager: typeof queryRunner.manager) => Promise<unknown>) =>
        callback(queryRunner.manager),
    ),
    getRepository: jest.fn(() => ({
      findOne: jest.fn(
        async ({ where }: any) => idempotencyRecords.get(where.key) ?? null,
      ),
    })),
  };

  const service = new SymptomLogService(
    planRepo as unknown as Repository<SymptomPlan>,
    logRepo as unknown as Repository<SymptomLog>,
    symptomRepo as unknown as Repository<Symptom>,
    dataSource as any,
    new SymptomSubjectService(),
    {
      lockCurrentCaregiverAccess: jest.fn().mockResolvedValue('patient'),
    } as unknown as PatientAccessService,
    { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
  );

  return {
    service,
    queryRunner,
    planRepo,
    logRepo,
    symptomRepo,
    idempotencyRecords,
    getSavedLog: () => savedLog,
    getSavedItems: () => savedItems,
  };
}

describe('SymptomLogService — Mood & Symptoms entry contract', () => {
  it('allows multiple entries for the same patient, plan, and local day', async () => {
    const harness = makeHarness();
    const patient = makePatient('UTC');
    const input = {
      plan_id: 'plan-1',
      logged_at: '2026-10-29T08:30:00.000Z',
      items: [{ symptom_id: 's1', severity: 5 }],
    };

    await harness.service.createLog(actor, patient, input);
    await harness.service.createLog(actor, patient, {
      ...input,
      logged_at: '2026-10-29T12:30:00.000Z',
    });

    const logSaves = harness.queryRunner.manager.save.mock.calls.filter(
      (call) => call.length === 1,
    );
    expect(logSaves).toHaveLength(2);
  });

  it('creates a manual note-only entry and derives log_day in the patient timezone', async () => {
    const harness = makeHarness();
    const patient = makePatient('Asia/Tehran');

    const result = await harness.service.createLog(actor, patient, {
      logged_at: '2026-10-29T21:30:00.000Z',
      note: '  حال عمومی ثابت بود  ',
      items: [],
    });

    expect(harness.planRepo.findOne).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      plan_id: null,
      patient_id: 'p1',
      mood_score: null,
      note: 'حال عمومی ثابت بود',
      log_day: '2026-10-30',
      timezone: 'Asia/Tehran',
      items: [],
    });
    expect(result.logged_at.toISOString()).toBe('2026-10-29T21:30:00.000Z');
  });

  it('persists independent per-symptom severities at the current 1 and 10 boundaries', async () => {
    const harness = makeHarness();

    await harness.service.createLog(actor, makePatient(), {
      logged_at: '2026-10-29T08:30:00.000Z',
      mood_score: 8,
      items: [
        { symptom_id: 's1', severity: 1 },
        { symptom_id: 's2', severity: 10 },
      ],
    });

    expect(harness.getSavedItems()).toEqual([
      { log_id: 'log-1', symptom_id: 's1', severity: 1 },
      { log_id: 'log-1', symptom_id: 's2', severity: 10 },
    ]);
  });

  it('accepts a symptom without severity and deduplicates identical items', async () => {
    const harness = makeHarness();

    await harness.service.createLog(actor, makePatient(), {
      plan_id: 'plan-1',
      items: [{ symptom_id: 's1' }, { symptom_id: 's1', severity: null }],
    });

    expect(harness.getSavedItems()).toEqual([
      { log_id: 'log-1', symptom_id: 's1', severity: null },
    ]);
  });

  it('rejects duplicate symptoms with conflicting severities instead of choosing one', async () => {
    const harness = makeHarness();

    await expect(
      harness.service.createLog(actor, makePatient(), {
        items: [
          { symptom_id: 's1', severity: 2 },
          { symptom_id: 's1', severity: 7 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a symptom ID that is not in the catalog', async () => {
    const harness = makeHarness({ knownSymptomIds: ['s1'] });

    await expect(
      harness.service.createLog(actor, makePatient(), {
        items: [{ symptom_id: 'missing' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(harness.queryRunner.manager.save).not.toHaveBeenCalled();
  });

  it('rejects severity outside [0, 10]', async () => {
    const harness = makeHarness();

    await expect(
      harness.service.createLog(actor, makePatient(), {
        plan_id: 'plan-1',
        items: [{ symptom_id: 's1', severity: 11 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      harness.service.createLog(actor, makePatient(), {
        plan_id: 'plan-1',
        items: [{ symptom_id: 's1', severity: -1 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects mood_score outside [0, 10]', async () => {
    const harness = makeHarness();

    await expect(
      harness.service.createLog(actor, makePatient(), {
        plan_id: 'plan-1',
        mood_score: 12,
        items: [{ symptom_id: 's1', severity: 5 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('enforces the 200-Unicode-character note limit at the exact boundary', async () => {
    const harness = makeHarness();
    const exactlyAtLimit = `${'آ'.repeat(199)}😊`;
    expect(Array.from(exactlyAtLimit)).toHaveLength(200);

    await harness.service.createLog(actor, makePatient(), {
      note: exactlyAtLimit,
      items: [],
    });
    expect(harness.getSavedLog().note).toBe(exactlyAtLimit);

    await expect(
      harness.service.createLog(actor, makePatient(), {
        note: `${exactlyAtLimit}آ`,
        items: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a logged_at value without an explicit timezone offset', async () => {
    const harness = makeHarness();

    await expect(
      harness.service.createLog(actor, makePatient(), {
        logged_at: '2026-10-29T08:30:00',
        items: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('replays one Idempotency-Key once and conflicts when its payload changes', async () => {
    const harness = makeHarness();
    const patient = makePatient();
    const input = {
      logged_at: '2026-10-29T08:30:00.000Z',
      mood_score: 5,
      items: [{ symptom_id: 's1' }],
    };

    const first = await harness.service.createLog(
      actor,
      patient,
      input,
      'attempt-1',
    );
    const replay = await harness.service.createLog(
      actor,
      patient,
      input,
      'attempt-1',
    );

    expect(replay.log_id).toBe(first.log_id);
    expect(harness.queryRunner.manager.insert).toHaveBeenCalledTimes(1);
    expect(
      harness.queryRunner.manager.save.mock.calls.filter(
        (call) => call.length === 1,
      ),
    ).toHaveLength(1);

    await expect(
      harness.service.createLog(
        actor,
        patient,
        { ...input, mood_score: 8 },
        'attempt-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('replays a request without logged_at even when server time advances', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-10-29T08:30:00Z'));
      const harness = makeHarness();
      const patient = makePatient();
      const input = { mood_score: 5, items: [] };
      const first = await harness.service.createLog(
        actor,
        patient,
        input,
        'no-time-key',
      );
      jest.setSystemTime(new Date('2026-10-29T08:35:00Z'));
      const replay = await harness.service.createLog(
        actor,
        patient,
        input,
        'no-time-key',
      );
      expect(replay.log_id).toBe(first.log_id);
      expect(harness.queryRunner.manager.insert).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects log creation when the plan belongs to another patient', async () => {
    const harness = makeHarness({ planPatientId: 'someone-else' });

    await expect(
      harness.service.createLog(actor, makePatient(), {
        plan_id: 'plan-1',
        items: [{ symptom_id: 's1', severity: 5 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('clamps an unsafe recent-log limit instead of forwarding it to TypeORM', async () => {
    const harness = makeHarness();

    await harness.service.getRecentLogs('p1', 5000);

    expect(harness.logRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
  });
});
