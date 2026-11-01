import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../auth/enums/user-role.enum';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';
import { ActivityPlanService } from '../services/activityPlan.service';
import { ActivityPlanController } from './activityPlan.controller';
import { ActivityLogController } from './activityLog.controller';
import { ActivityLogService } from '../services/activityLog.service';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.CAREGIVER };

describe('Activity authorization', () => {
  it('requires edit_activities for managed Plan creation', async () => {
    const access = {
      resolvePatientForActor: jest.fn().mockResolvedValue({ patient_id: 'p2' }),
    };
    const plans = { createPlan: jest.fn().mockResolvedValue({}) };
    const controller = new ActivityPlanController(
      plans as unknown as ActivityPlanService,
      access as unknown as PatientAccessService,
    );
    await controller.create(actor, {
      patient_id: 'p2',
      frequency_type: ActivityFrequencyType.AS_NEEDED,
    });
    expect(access.resolvePatientForActor).toHaveBeenCalledWith(
      actor,
      'p2',
      CaregiverPermission.EDIT_ACTIVITIES,
    );
  });

  it('does not call domain service after unauthorized access', async () => {
    const access = {
      resolvePatientForActor: jest
        .fn()
        .mockRejectedValue(new ForbiddenException()),
    };
    const plans = { createPlan: jest.fn() };
    const controller = new ActivityPlanController(
      plans as unknown as ActivityPlanService,
      access as unknown as PatientAccessService,
    );
    await expect(
      controller.create(actor, {
        patient_id: 'p2',
        frequency_type: ActivityFrequencyType.AS_NEEDED,
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(plans.createPlan).not.toHaveBeenCalled();
  });
  it('authorizes activity logs before forwarding the idempotency key', async () => {
    const patient = { patient_id: 'p2' };
    const access = {
      resolvePatientForActor: jest.fn().mockResolvedValue(patient),
    };
    const logs = { logActivity: jest.fn().mockResolvedValue({ id: 'log-1' }) };
    const controller = new ActivityLogController(
      logs as unknown as ActivityLogService,
      access as unknown as PatientAccessService,
    );
    const dto = { patient_id: 'p2', activity_plan_id: 'a1' };
    await controller.log(actor, dto, 'request-key');
    expect(access.resolvePatientForActor).toHaveBeenCalledWith(
      actor,
      'p2',
      CaregiverPermission.EDIT_ACTIVITIES,
    );
    expect(logs.logActivity).toHaveBeenCalledWith(
      actor,
      patient,
      dto,
      'request-key',
    );
    expect(
      access.resolvePatientForActor.mock.invocationCallOrder[0],
    ).toBeLessThan(logs.logActivity.mock.invocationCallOrder[0]);
  });

  it('does not replay activity logs after patient access is denied', async () => {
    const access = {
      resolvePatientForActor: jest
        .fn()
        .mockRejectedValue(new ForbiddenException()),
    };
    const logs = { logActivity: jest.fn() };
    const controller = new ActivityLogController(
      logs as unknown as ActivityLogService,
      access as unknown as PatientAccessService,
    );
    await expect(
      controller.log(
        actor,
        { patient_id: 'p2', activity_plan_id: 'a1' },
        'request-key',
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(logs.logActivity).not.toHaveBeenCalled();
  });
});
