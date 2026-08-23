import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../auth/enums/user-role.enum';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';
import { ActivityPlanService } from '../services/activityPlan.service';
import { ActivityPlanController } from './activityPlan.controller';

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
});
