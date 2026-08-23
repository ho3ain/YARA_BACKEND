import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { PatientAccessService } from './patientAccess.service';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { PatientCaregiver } from '../../../entities/user-profiles/patient-caregiver.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { CaregiverPermission } from '../enums/caregiver-permission.enum';

const actor = { sub: 'user-1', user_id: 'user-1', role: UserRole.PATIENT };

describe('PatientAccessService subject resolution', () => {
  let patientRepo: Pick<Repository<Patient>, 'findOne'>;
  let caregiverRepo: Pick<Repository<Caregiver>, 'findOne'>;
  let relationRepo: Pick<Repository<PatientCaregiver>, 'findOne'>;
  let service: PatientAccessService;

  beforeEach(() => {
    patientRepo = { findOne: jest.fn() };
    caregiverRepo = { findOne: jest.fn() };
    relationRepo = { findOne: jest.fn() };
    service = new PatientAccessService(
      relationRepo as Repository<PatientCaregiver>,
      patientRepo as Repository<Patient>,
      caregiverRepo as Repository<Caregiver>,
    );
  });

  it('resolves the actor own Patient from user_id without is_self', async () => {
    const patient = { patient_id: 'p1', user_id: 'user-1' } as Patient;
    (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);

    await expect(service.resolvePatientForActor(actor)).resolves.toBe(patient);
    expect(patientRepo.findOne).toHaveBeenCalledWith({
      where: { user_id: 'user-1' },
    });
  });

  it('resolves a Patient without an account through caregiver relationship', async () => {
    const patient = { patient_id: 'p2', user_id: null } as Patient;
    const caregiver = { caregiver_id: 'c1', user_id: 'user-1' } as Caregiver;
    (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);
    (caregiverRepo.findOne as jest.Mock).mockResolvedValue(caregiver);
    (relationRepo.findOne as jest.Mock).mockResolvedValue({
      patient_id: 'p2',
      caregiver_id: 'c1',
      deleted_at: null,
    });

    await expect(service.resolvePatientForActor(actor, 'p2')).resolves.toBe(
      patient,
    );
  });

  it('accepts a legacy-cased stored permission for a managed Patient', async () => {
    const patient = { patient_id: 'p2', user_id: null } as Patient;
    (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);
    (caregiverRepo.findOne as jest.Mock).mockResolvedValue({
      caregiver_id: 'c1',
      user_id: 'user-1',
    });
    (relationRepo.findOne as jest.Mock).mockResolvedValue({
      patient_id: 'p2',
      caregiver_id: 'c1',
      permissions: ['VIEW_MEDICATIONS'],
      deleted_at: null,
    });

    await expect(
      service.resolvePatientForActor(
        actor,
        'p2',
        CaregiverPermission.VIEW_MEDICATIONS,
      ),
    ).resolves.toBe(patient);
  });

  it('rejects a managed Patient operation without the required permission', async () => {
    (patientRepo.findOne as jest.Mock).mockResolvedValue({
      patient_id: 'p2',
      user_id: null,
    });
    (caregiverRepo.findOne as jest.Mock).mockResolvedValue({
      caregiver_id: 'c1',
      user_id: 'user-1',
    });
    (relationRepo.findOne as jest.Mock).mockResolvedValue({
      patient_id: 'p2',
      caregiver_id: 'c1',
      permissions: [CaregiverPermission.VIEW_PROFILE],
      deleted_at: null,
    });

    await expect(
      service.resolvePatientForActor(
        actor,
        'p2',
        CaregiverPermission.EDIT_MEDICATIONS,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects access to another Patient without a relationship', async () => {
    (patientRepo.findOne as jest.Mock).mockResolvedValue({
      patient_id: 'p2',
      user_id: null,
    });
    (caregiverRepo.findOne as jest.Mock).mockResolvedValue({
      caregiver_id: 'c1',
      user_id: 'user-1',
    });
    (relationRepo.findOne as jest.Mock).mockResolvedValue(null);

    await expect(service.resolvePatientForActor(actor, 'p2')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects implicit self resolution when no linked Patient exists', async () => {
    (patientRepo.findOne as jest.Mock).mockResolvedValue(null);
    await expect(service.resolvePatientForActor(actor)).rejects.toThrow(
      NotFoundException,
    );
  });
});
