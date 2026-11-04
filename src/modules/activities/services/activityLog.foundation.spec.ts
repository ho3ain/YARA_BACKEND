import { AuditService } from '../../audit/services/audit.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { BadRequestException } from '@nestjs/common';
import { DataSource, Repository, EntityManager } from 'typeorm';
import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { ActivityAggregationService } from '../analytics/activityAggregation.service';
import { ActivityLogService } from './activityLog.service';
import { ActivitySubjectService } from './activitySubject.service';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };

describe('ActivityLogService consistency', () => {
  it('rejects a Log whose Plan belongs to another Patient', async () => {
    const service = new ActivityLogService(
      {} as Repository<ActivityLog>,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ id: 'a1', patient_id: 'other', active: true }),
      } as unknown as Repository<ActivityPlan>,
      {} as DataSource,
      {} as ActivityAggregationService,
      new ActivitySubjectService(),
      {
        lockCurrentCaregiverAccess: jest.fn().mockResolvedValue('patient'),
      } as unknown as PatientAccessService,
      {
        log: jest.fn().mockResolvedValue(undefined),
      } as unknown as AuditService,
    );
    await expect(
      service.logActivity(actor, { patient_id: 'p1' } as Patient, {
        activity_plan_id: 'a1',
        patient_id: 'p1',
      }),
    ).rejects.toThrow(BadRequestException);
  });
  it('does not complete a different occurrence when an occurrence id is supplied', async () => {
    const findOne = jest.fn().mockResolvedValue(null);
    const manager = {
      create: jest.fn((_entity, value: object) => value),
      save: jest.fn((value: object) =>
        Promise.resolve({ ...value, id: 'log-1' }),
      ),
      findOne,
    };
    const service = new ActivityLogService(
      {} as Repository<ActivityLog>,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ id: 'a1', patient_id: 'p1', active: true }),
      } as unknown as Repository<ActivityPlan>,
      {
        transaction: async (
          work: (manager: EntityManager) => Promise<unknown>,
        ) => work(manager as unknown as EntityManager),
      } as unknown as DataSource,
      {
        aggregate: jest.fn().mockResolvedValue(null),
      } as unknown as ActivityAggregationService,
      new ActivitySubjectService(),
      {
        lockCurrentCaregiverAccess: jest.fn().mockResolvedValue('patient'),
      } as unknown as PatientAccessService,
      {
        log: jest.fn().mockResolvedValue(undefined),
      } as unknown as AuditService,
    );
    await service.logActivity(
      actor,
      { patient_id: 'p1', timezone: 'UTC' } as Patient,
      {
        activity_plan_id: 'a1',
        patient_id: 'p1',
        reminder_occurrence_id: 'occ-1',
      },
    );
    const calls = findOne.mock.calls as unknown as Array<
      [unknown, { where: Record<string, unknown> }]
    >;
    expect(calls[0][1].where).toMatchObject({
      patient_id: 'p1',
      activity_plan_id: 'a1',
      reminder_occurrence_id: 'occ-1',
      completed: false,
    });
  });
});
