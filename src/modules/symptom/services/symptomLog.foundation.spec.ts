import { Repository } from 'typeorm';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { SymptomSubjectService } from './symptomSubject.service';
import { SymptomLogService } from './symptomLog.service';
import { SymptomFrequencyType } from '../../../entities/symptom/symptomPlan.entity';
import { BadRequestException, ConflictException } from '@nestjs/common';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };
const patient = {
  patient_id: 'p1',
  user_id: 'u1',
  timezone: 'UTC',
} as unknown as Patient;

const makeQueryRunner = (existingToday: SymptomLog | null = null) => ({
  connect: jest.fn(),
  startTransaction: jest.fn(),
  commitTransaction: jest.fn(),
  rollbackTransaction: jest.fn(),
  release: jest.fn(),
  manager: {
    findOne: jest.fn(async () => existingToday),
    create: (_e: any, v: any) => v,
    save: jest.fn(async (_e: any, v: any) => ({
      log_id: 'log-1',
      ...v,
    })),
  },
});

describe('SymptomLogService — Epic 8 canonical contract', () => {
  it('enforces one log per (patient, plan, day) at the application layer', async () => {
    const existing: SymptomLog = {
      log_id: 'log-prev',
      plan_id: 'plan-1',
      patient_id: 'p1',
      recorded_by_user_id: 'u1',
      user_id: 'u1',
      profile_id: 'p1',
      logged_at: new Date(),
      log_day: new Date().toISOString().slice(0, 10),
      timezone: 'UTC',
      mood_score: null,
      note: null,
      legacy_source: null,
      legacy_source_id: null,
      created_at: new Date(),
      plan: undefined as any,
      patient: undefined as any,
      recorded_by: undefined as any,
      items: [],
    };
    const planRepo = {
      findOne: jest.fn(async () => ({
        plan_id: 'plan-1',
        patient_id: 'p1',
        active: true,
        frequency_type: SymptomFrequencyType.DAILY,
      })),
    };
    const logRepo = { findOne: jest.fn() };
    const dataSource = { createQueryRunner: () => makeQueryRunner(existing) };
    const service = new SymptomLogService(
      planRepo as unknown as Repository<SymptomPlan>,
      logRepo as unknown as Repository<SymptomLog>,
      dataSource as any,
      new SymptomSubjectService(),
    );

    await expect(
      service.createLog(actor, patient, {
        plan_id: 'plan-1',
        items: [{ symptom_id: 's1', severity: 5 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects severity outside [0, 10]', async () => {
    const planRepo = {
      findOne: jest.fn(async () => ({
        plan_id: 'plan-1',
        patient_id: 'p1',
        active: true,
        frequency_type: SymptomFrequencyType.DAILY,
      })),
    };
    const logRepo = { findOne: jest.fn() };
    const dataSource = { createQueryRunner: () => makeQueryRunner(null) };
    const service = new SymptomLogService(
      planRepo as unknown as Repository<SymptomPlan>,
      logRepo as unknown as Repository<SymptomLog>,
      dataSource as any,
      new SymptomSubjectService(),
    );

    await expect(
      service.createLog(actor, patient, {
        plan_id: 'plan-1',
        items: [{ symptom_id: 's1', severity: 11 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.createLog(actor, patient, {
        plan_id: 'plan-1',
        items: [{ symptom_id: 's1', severity: -1 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects mood_score outside [0, 10]', async () => {
    const planRepo = {
      findOne: jest.fn(async () => ({
        plan_id: 'plan-1',
        patient_id: 'p1',
        active: true,
        frequency_type: SymptomFrequencyType.DAILY,
      })),
    };
    const logRepo = { findOne: jest.fn() };
    const dataSource = { createQueryRunner: () => makeQueryRunner(null) };
    const service = new SymptomLogService(
      planRepo as unknown as Repository<SymptomPlan>,
      logRepo as unknown as Repository<SymptomLog>,
      dataSource as any,
      new SymptomSubjectService(),
    );

    await expect(
      service.createLog(actor, patient, {
        plan_id: 'plan-1',
        mood_score: 12,
        items: [{ symptom_id: 's1', severity: 5 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects log creation when plan patient_id does not match', async () => {
    const planRepo = {
      findOne: jest.fn(async () => ({
        plan_id: 'plan-1',
        patient_id: 'someone-else',
        active: true,
        frequency_type: SymptomFrequencyType.DAILY,
      })),
    };
    const logRepo = { findOne: jest.fn() };
    const dataSource = { createQueryRunner: () => makeQueryRunner(null) };
    const service = new SymptomLogService(
      planRepo as unknown as Repository<SymptomPlan>,
      logRepo as unknown as Repository<SymptomLog>,
      dataSource as any,
      new SymptomSubjectService(),
    );

    await expect(
      service.createLog(actor, patient, {
        plan_id: 'plan-1',
        items: [{ symptom_id: 's1', severity: 5 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
