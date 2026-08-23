import { ForbiddenException } from '@nestjs/common';

jest.mock('../services/patientMedication.service', () => ({
  PatientMedicationService: class PatientMedicationService {},
}));

import { PatientMedicationController } from './patientMedication.controller';
import { PatientMedicationService } from '../services/patientMedication.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.CAREGIVER };

describe('PatientMedicationController access mapping', () => {
  const medicationService = {
    listPatientMedications: jest.fn(),
    addPatientMedication: jest.fn(),
  };
  const patientAccess = {
    resolvePatientIdForActor: jest.fn(),
  };
  const controller = new PatientMedicationController(
    medicationService as unknown as PatientMedicationService,
    patientAccess as unknown as PatientAccessService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('requires view permission for managed medication reads', async () => {
    patientAccess.resolvePatientIdForActor.mockResolvedValue('p2');
    await controller.list(actor, { patient_id: 'p2' });

    expect(patientAccess.resolvePatientIdForActor).toHaveBeenCalledWith(
      actor,
      'p2',
      CaregiverPermission.VIEW_MEDICATIONS,
    );
  });

  it('requires edit permission for managed medication writes', async () => {
    patientAccess.resolvePatientIdForActor.mockResolvedValue('p2');
    await controller.create(
      actor,
      { patient_id: 'p2' },
      { medication_id: 'm1' },
    );

    expect(patientAccess.resolvePatientIdForActor).toHaveBeenCalledWith(
      actor,
      'p2',
      CaregiverPermission.EDIT_MEDICATIONS,
    );
  });

  it('does not call domain business logic when access is denied', async () => {
    patientAccess.resolvePatientIdForActor.mockRejectedValue(
      new ForbiddenException(),
    );

    await expect(controller.list(actor, { patient_id: 'p2' })).rejects.toThrow(
      ForbiddenException,
    );
    expect(medicationService.listPatientMedications).not.toHaveBeenCalled();
  });
});
