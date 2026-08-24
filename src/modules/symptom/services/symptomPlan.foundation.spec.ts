import { Repository } from 'typeorm';
import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import { SymptomPlanItem } from '../../../entities/symptom/symptomPlanItem.entity';
import { SymptomReminderLink } from '../../../entities/symptom/symptom-reminder-link.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { SymptomSubjectService } from './symptomSubject.service';
import { SymptomPlanService } from './symptomPlan.service';
import {
  SymptomFrequencyType,
} from '../../../entities/symptom/symptomPlan.entity';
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
      create: jest.fn((value: SymptomPlan) => value as SymptomPlan),
      save: jest.fn(async (value: SymptomPlan) => ({
        ...value,
        plan_id: 'plan-1',
      })),
      findOne: jest.fn(async ({ where }: any) => ({
        plan_id: where.plan_id,
        patient_id: where.patient_id,
        active: true,
        frequency_type: SymptomFrequencyType.DAILY,
      })),
    };
    const itemRepo = { save: jest.fn(async (v) => v) };
    const linkRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: SymptomReminderLink) => value),
      save: jest.fn(async (v: SymptomReminderLink) => v),
    };
    const reminder = {
      createForActor: jest
        .fn()
        .mockResolvedValue({ reminder_id: 'r1' }),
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
          save: jest.fn(async (_e: any, v: any) => ({
            plan_id: 'plan-1',
            ...v,
          })),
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
      start_date: '2026-08-24',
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
      findOne: jest
        .fn()
        .mockResolvedValue({ plan_id: 'plan-1', active: true }),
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
