import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { PatientAccessService } from './patientAccess.service';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { Connection } from '../../connection/entities/connection.entity';
import { RelationshipConsent } from '../../consents/entities/relationship-consent.entity';
import { AuditService } from '../../audit/services/audit.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import { CaregiverPermission } from '../enums/caregiver-permission.enum';
import {
  AuthorizationPolicyService,
  HealthViewRequest,
} from '../../authorization/services/authorization-policy.service';
import { HealthAccessLevel } from '../../authorization/health-access-level';
import { ForbiddenException as HttpForbiddenException } from '@nestjs/common';

const actor = { sub: 'user-1', user_id: 'user-1', role: UserRole.PATIENT };

describe('PatientAccessService subject resolution', () => {
  let patientRepo: Pick<Repository<Patient>, 'findOne'>;
  let caregiverRepo: Pick<Repository<Caregiver>, 'findOne'>;
  let relationRepo: Pick<Repository<Connection>, 'findOne' | 'find'>;
  let consentRepo: Pick<Repository<RelationshipConsent>, 'findOne'>;
  let audit: Pick<AuditService, 'log'>;
  let service: PatientAccessService;
  let healthPolicy: AuthorizationPolicyService;

  beforeEach(() => {
    patientRepo = { findOne: jest.fn() };
    caregiverRepo = { findOne: jest.fn() };
    relationRepo = { findOne: jest.fn(), find: jest.fn() };
    consentRepo = { findOne: jest.fn() };
    audit = { log: jest.fn().mockResolvedValue(undefined) };
    healthPolicy = {
      requireView: jest.fn(),
      canView: jest.fn(),
    } as unknown as AuthorizationPolicyService;
    service = new PatientAccessService(
      relationRepo as Repository<Connection>,
      consentRepo as Repository<RelationshipConsent>,
      patientRepo as Repository<Patient>,
      caregiverRepo as Repository<Caregiver>,
      healthPolicy,
      audit as AuditService,
    );
  });

  describe('doctor branch (OPS-015)', () => {
    const doctor = { sub: 'doc-1', user_id: 'doc-1', role: UserRole.DOCTOR };

    it('delegates to the AuthorizationPolicyService for a doctor target view', async () => {
      const patient = { patient_id: 'p9', user_id: 'patient-9' } as Patient;
      (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);
      (healthPolicy.requireView as jest.Mock).mockResolvedValue({
        allowed: true,
        reasonCode: 'ACTIVE_CONNECTION',
      });

      await expect(
        service.resolvePatientForActor(doctor, 'p9', undefined, {
          level: HealthAccessLevel.L2,
          reason: 'treatment review',
          correlationId: 'corr-1',
        }),
      ).resolves.toBe(patient);

      const requireViewCalls = (healthPolicy.requireView as jest.Mock).mock
        .calls as Array<[HealthViewRequest]>;
      expect(requireViewCalls[0][0]).toEqual({
        actor: doctor,
        targetPatientId: 'p9',
        level: HealthAccessLevel.L2,
        reason: 'treatment review',
        requiredPermission: undefined,
        correlationId: 'corr-1',
      });
    });

    it('propagates a policy denial as a 403 (fail closed)', async () => {
      const patient = { patient_id: 'p9', user_id: 'patient-9' } as Patient;
      (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);
      (healthPolicy.requireView as jest.Mock).mockRejectedValue(
        new HttpForbiddenException('denied'),
      );

      await expect(
        service.resolvePatientForActor(doctor, 'p9'),
      ).rejects.toThrow(HttpForbiddenException);
    });

    it('defaults the doctor exposure level to the sensitive floor (L2)', async () => {
      const patient = { patient_id: 'p9', user_id: 'patient-9' } as Patient;
      (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);
      (healthPolicy.requireView as jest.Mock).mockResolvedValue({
        allowed: true,
        reasonCode: 'ACTIVE_CONNECTION',
      });

      await service.resolvePatientForActor(doctor, 'p9');

      const calls = (healthPolicy.requireView as jest.Mock).mock.calls as Array<
        [HealthViewRequest]
      >;
      const call = calls[0][0];
      expect(call.level).toBe(HealthAccessLevel.L2);
    });
  });

  it('resolves the actor own Patient from user_id without is_self', async () => {
    const patient = { patient_id: 'p1', user_id: 'user-1' } as Patient;
    (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);

    await expect(service.resolvePatientForActor(actor)).resolves.toBe(patient);
    expect(patientRepo.findOne).toHaveBeenCalledWith({
      where: { user_id: 'user-1' },
    });
  });

  it('fails closed for a Patient without an account when no subject consent evidence can exist', async () => {
    const patient = { patient_id: 'p2', user_id: null } as Patient;
    (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);
    (caregiverRepo.findOne as jest.Mock).mockResolvedValue({
      caregiver_id: 'c1',
      user_id: 'user-1',
    });
    (relationRepo.find as jest.Mock).mockResolvedValue([
      { id: 'conn', isActive: () => true },
    ]);
    const consentError = await service
      .resolvePatientForActor(actor, 'p2')
      .catch((e: unknown) => e);
    expect(consentError).toBeInstanceOf(ForbiddenException);
    expect((consentError as ForbiddenException).getResponse()).toMatchObject({
      error_code: 'CONSENT_WITHDRAWN',
      retryable: false,
    });
  });

  it('accepts a legacy-cased stored permission for a managed Patient', async () => {
    const patient = { patient_id: 'p2', user_id: 'subject-2' } as Patient;
    (patientRepo.findOne as jest.Mock).mockResolvedValue(patient);
    (caregiverRepo.findOne as jest.Mock).mockResolvedValue({
      caregiver_id: 'c1',
      user_id: 'user-1',
    });
    (relationRepo.find as jest.Mock).mockResolvedValue([
      {
        id: 'conn-1',
        permissions: ['VIEW_MEDICATIONS'],
        isActive: () => true,
      },
    ]);
    (consentRepo.findOne as jest.Mock).mockResolvedValue({
      permission_snapshot: ['view_medications'],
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
      user_id: 'subject-2',
    });
    (caregiverRepo.findOne as jest.Mock).mockResolvedValue({
      caregiver_id: 'c1',
      user_id: 'user-1',
    });
    (relationRepo.find as jest.Mock).mockResolvedValue([
      {
        id: 'conn-1',
        permissions: [CaregiverPermission.VIEW_PROFILE],
        isActive: () => true,
      },
    ]);
    (consentRepo.findOne as jest.Mock).mockResolvedValue({
      permission_snapshot: [CaregiverPermission.VIEW_PROFILE],
    });

    await expect(
      service.resolvePatientForActor(
        actor,
        'p2',
        CaregiverPermission.EDIT_MEDICATIONS,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('Q15: blocks access when duplicate ACTIVE caregiver relationships exist (RELATIONSHIP_AMBIGUOUS)', async () => {
    (patientRepo.findOne as jest.Mock).mockResolvedValue({
      patient_id: 'p2',
      user_id: 'subject-2',
    });
    (caregiverRepo.findOne as jest.Mock).mockResolvedValue({
      caregiver_id: 'c1',
      user_id: 'user-1',
    });
    (relationRepo.find as jest.Mock).mockResolvedValue([
      { id: 'conn-1', permissions: [], isActive: () => true },
      { id: 'conn-2', permissions: [], isActive: () => true },
    ]);

    const ambiguityError = await service
      .resolvePatientForActor(actor, 'p2')
      .catch((e: unknown) => e);
    expect(ambiguityError).toBeInstanceOf(ForbiddenException);
    expect((ambiguityError as ForbiddenException).getResponse()).toMatchObject({
      error_code: 'RELATIONSHIP_AMBIGUOUS',
      retryable: false,
    });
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
    (relationRepo.find as jest.Mock).mockResolvedValue([]);
    (relationRepo.findOne as jest.Mock).mockResolvedValue(null);

    await expect(service.resolvePatientForActor(actor, 'p2')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects implicit self resolution with PATIENT_PROFILE_REQUIRED when no linked Patient exists', async () => {
    (patientRepo.findOne as jest.Mock).mockResolvedValue(null);

    await expect(service.resolvePatientForActor(actor)).rejects.toMatchObject({
      response: {
        error_code: 'PATIENT_PROFILE_REQUIRED',
        message: 'Self patient profile not found',
      },
    });
    await expect(service.resolvePatientForActor(actor)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('keeps an explicitly requested missing Patient as generic NOT_FOUND', async () => {
    (patientRepo.findOne as jest.Mock).mockResolvedValue(null);

    const error = await service
      .resolvePatientForActor(actor, 'missing-patient')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).not.toMatchObject({
      error_code: 'PATIENT_PROFILE_REQUIRED',
    });
  });
});
