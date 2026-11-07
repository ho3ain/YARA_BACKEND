import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../entities/service-case.entity';
import { CaseAccessPolicyService } from './access-policy.service';

const service = new CaseAccessPolicyService();
const patient: AuthenticatedUser = {
  sub: 'p1',
  user_id: 'p1',
  role: UserRole.PATIENT,
};
const otherPatient: AuthenticatedUser = {
  sub: 'p2',
  user_id: 'p2',
  role: UserRole.PATIENT,
};
const assigned: AuthenticatedUser = {
  sub: 'ph1',
  user_id: 'ph1',
  role: UserRole.PHARMACIST,
};
const otherPharmacist: AuthenticatedUser = {
  sub: 'ph2',
  user_id: 'ph2',
  role: UserRole.PHARMACIST,
};
const admin: AuthenticatedUser = {
  sub: 'a1',
  user_id: 'a1',
  role: UserRole.ADMIN,
  permissions: ['service_case.admin.manage'],
};

function caseRow(overrides: Partial<ServiceCase> = {}): ServiceCase {
  return {
    case_id: 'case-1',
    owner_user_id: 'p1',
    patient_user_id: 'p1',
    assigned_provider_user_id: 'ph1',
    status: 'in_consultation',
    payment_id: null,
    ...overrides,
  } as unknown as ServiceCase;
}

describe('CaseAccessPolicyService — object-level authorization', () => {
  it('blocks cross-patient IDOR on every read/write surface', () => {
    for (const operation of [
      'read',
      'read_clinical',
      'message',
      'download',
      'cancel',
      'feedback',
      'consent',
    ] as const) {
      expect(service.decide(otherPatient, caseRow(), operation).allowed).toBe(
        false,
      );
    }
  });

  it('blocks a pharmacist who is not assigned, even with the correct role', () => {
    expect(
      service.decide(otherPharmacist, caseRow(), 'provider_read').reason,
    ).toBe('PROVIDER_NOT_ASSIGNED');
    expect(service.decide(otherPharmacist, caseRow(), 'message').allowed).toBe(
      false,
    );
  });

  it('allows the assigned pharmacist only while the case is writable', () => {
    expect(service.decide(assigned, caseRow(), 'provider_write').allowed).toBe(
      true,
    );
    expect(
      service.decide(
        assigned,
        caseRow({ status: 'completed' }),
        'provider_write',
      ).reason,
    ).toBe('CASE_NOT_OPEN_FOR_WRITES');
    expect(
      service.decide(
        assigned,
        caseRow({ status: 'awaiting_assignment' }),
        'provider_write',
      ).allowed,
    ).toBe(false);
  });

  it('requires live case-scoped consent for clinical health-record reads', () => {
    expect(
      service.decide(assigned, caseRow(), 'read_clinical', {
        consentActive: false,
      }).reason,
    ).toBe('CONSENT_REQUIRED');
    expect(
      service.decide(assigned, caseRow(), 'read_clinical', {
        consentActive: true,
      }).allowed,
    ).toBe(true);
  });

  it('never lets a provider cancel, grant consent or submit feedback', () => {
    expect(service.decide(assigned, caseRow(), 'cancel').allowed).toBe(false);
    expect(service.decide(assigned, caseRow(), 'consent').allowed).toBe(false);
    expect(service.decide(assigned, caseRow(), 'feedback').allowed).toBe(false);
  });

  it('allows an unpaid owner to cancel but forces paid cases through refund workflow', () => {
    expect(
      service.decide(patient, caseRow({ status: 'draft' }), 'cancel').allowed,
    ).toBe(true);
    expect(
      service.decide(
        patient,
        caseRow({ status: 'draft', payment_id: 'pay-1' }),
        'cancel',
      ).reason,
    ).toBe('PAID_CASE_REQUIRES_REFUND_WORKFLOW');
  });

  it('allows feedback only after completion', () => {
    expect(
      service.decide(patient, caseRow({ status: 'answered' }), 'feedback')
        .allowed,
    ).toBe(false);
    expect(
      service.decide(patient, caseRow({ status: 'completed' }), 'feedback')
        .allowed,
    ).toBe(true);
  });

  it('requires an explicit admin permission for metadata reads', () => {
    expect(service.decide(admin, caseRow(), 'admin_metadata').allowed).toBe(
      true,
    );
    expect(
      service.decide({ ...admin, permissions: [] }, caseRow(), 'admin_metadata')
        .allowed,
    ).toBe(false);
    expect(service.decide(patient, caseRow(), 'admin_metadata').allowed).toBe(
      false,
    );
  });

  it('denies unsupported roles and unknown operations by default', () => {
    const caregiver = {
      sub: 'c1',
      user_id: 'c1',
      role: UserRole.CAREGIVER,
    } as AuthenticatedUser;
    expect(service.decide(caregiver, caseRow(), 'read').allowed).toBe(false);
    expect(service.decide(patient, caseRow(), 'admin_metadata').allowed).toBe(
      false,
    );
  });

  it('keeps terminal cases readable but not writable', () => {
    expect(
      service.decide(patient, caseRow({ status: 'refunded' }), 'read').allowed,
    ).toBe(true);
    expect(
      service.decide(patient, caseRow({ status: 'refunded' }), 'message')
        .allowed,
    ).toBe(false);
    expect(
      service.decide(patient, caseRow({ status: 'refunded' }), 'consent')
        .allowed,
    ).toBe(false);
  });
});
