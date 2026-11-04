import { NotFoundException } from '@nestjs/common';

import { UserRole } from '../../auth/enums/user-role.enum';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { SymptomLogController } from './symptomLog.controller';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.PATIENT };
const patient = { patient_id: 'p1', user_id: 'u1', timezone: 'UTC' };

function makeController(plan: any = null) {
  const logService = {
    createLog: jest.fn(() => Promise.resolve({ log_id: 'log-1' })),
  };
  const planService = {
    findById: jest.fn(() => Promise.resolve(plan as unknown)),
  };
  const patientAccess = {
    resolvePatientForActor: jest.fn(() => Promise.resolve(patient)),
  };
  const controller = new SymptomLogController(
    logService as any,
    planService as any,
    patientAccess as any,
  );
  return { controller, logService, planService, patientAccess };
}

describe('SymptomLogController.createLog', () => {
  it('resolves the self patient and forwards the key for a manual entry', async () => {
    const { controller, logService, planService, patientAccess } =
      makeController();
    const dto = { items: [], mood_score: null };

    await controller.createLog(actor, dto, 'attempt-1');

    expect(planService.findById).not.toHaveBeenCalled();
    expect(patientAccess.resolvePatientForActor).toHaveBeenCalledWith(
      actor,
      undefined,
      CaregiverPermission.LOG_SYMPTOMS,
    );
    expect(logService.createLog).toHaveBeenCalledWith(
      actor,
      patient,
      dto,
      'attempt-1',
    );
  });

  it('Q18: a mood-only entry resolves against LOG_MOOD alone', async () => {
    const { controller, patientAccess } = makeController();
    const dto = { items: [], mood_score: 5 };
    await controller.createLog(actor, dto, undefined);
    expect(patientAccess.resolvePatientForActor).toHaveBeenCalledWith(
      actor,
      undefined,
      CaregiverPermission.LOG_MOOD,
    );
    expect(patientAccess.resolvePatientForActor).not.toHaveBeenCalledWith(
      actor,
      undefined,
      CaregiverPermission.LOG_SYMPTOMS,
    );
  });

  it('authorizes against the plan patient for a reminder-linked entry', async () => {
    const { controller, patientAccess } = makeController({
      plan_id: 'plan-1',
      patient_id: 'p1',
    });

    await controller.createLog(
      actor,
      { plan_id: 'plan-1', patient_id: 'p1', items: [] },
      undefined,
    );

    expect(patientAccess.resolvePatientForActor).toHaveBeenCalledWith(
      actor,
      'p1',
      CaregiverPermission.LOG_SYMPTOMS,
    );
  });

  it('returns 404 before patient resolution when a supplied plan does not exist', async () => {
    const { controller, patientAccess, logService } = makeController(null);

    await expect(
      controller.createLog(
        actor as any,
        { plan_id: 'missing-plan', items: [] } as any,
        undefined,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(patientAccess.resolvePatientForActor).not.toHaveBeenCalled();
    expect(logService.createLog).not.toHaveBeenCalled();
  });
});
