import { BadRequestException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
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
    );
    await expect(
      service.logActivity(actor, { patient_id: 'p1' } as Patient, {
        activity_plan_id: 'a1',
        patient_id: 'p1',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
