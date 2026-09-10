import { BadRequestException, NotFoundException } from '@nestjs/common';

import { DoctorProfileService } from './doctorProfile.service';
import { UserRole } from '../../auth/enums/user-role.enum';

/**
 * OPS-013 — doctor profile rules: PATCH me upserts (creation demands the
 * complete professional identity), the license can never be emptied (the DB
 * CHECK is the hard stop — the service refuses first with a readable 400),
 * verification fields are never written from this surface, and every
 * transition audits its roadmap event.
 */
const DOCTOR = { sub: 'u-doc', user_id: 'u-doc', role: UserRole.DOCTOR };
const ADMIN = { sub: 'u-admin', user_id: 'u-admin', role: UserRole.ADMIN };

function makeService(params: { existing?: Record<string, unknown> | null } = {}) {
  const doctorRepo = {
    findOne: jest.fn(async () => params.existing ?? null),
    create: jest.fn((input: Record<string, unknown>) => ({ doctor_id: 'doc-new', ...input })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    update: jest.fn() as jest.Mock,
  };
  doctorRepo.update.mockImplementation(async () => undefined);
  const audit = { log: jest.fn() as jest.Mock };
  const service = new DoctorProfileService(doctorRepo as never, audit as never);
  return { service, doctorRepo, audit };
}

describe('DoctorProfileService (OPS-013)', () => {
  it('creates the profile on first PATCH me and audits doctor.profile.create', async () => {
    const { service, audit } = makeService({ existing: null });

    const result = await service.updateDoctorMe(DOCTOR, {
      first_name: 'Sara',
      last_name: 'Ahmadi',
      license_number: 'MD-12345',
    } as never);

    expect(result.doctor_id).toBe('doc-new');
    expect(result.user_id).toBe('u-doc');
    const created = audit.log.mock.calls[0][0];
    expect(created.action).toBe('doctor.profile.create');
    expect(created.payload).toMatchObject({ user_id: 'u-doc', license_number: 'MD-12345' });
  });

  it('refuses creation without names or license (readable 400 before the DB CHECK)', async () => {
    const { service, doctorRepo } = makeService({ existing: null });

    await expect(
      service.updateDoctorMe(DOCTOR, { first_name: 'Sara' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(doctorRepo.save).not.toHaveBeenCalled();
  });

  it('updates an existing profile and audits changed fields', async () => {
    const { service, doctorRepo, audit } = makeService({
      existing: { doctor_id: 'doc-1', user_id: 'u-doc', first_name: 'Old', last_name: 'Name', license_number: 'MD-1' },
    });

    await service.updateDoctorMe(DOCTOR, { last_name: 'New' } as never);

    const update = doctorRepo.update.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(update).toEqual({ last_name: 'New' });
    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('doctor.profile.update');
    expect(call.payload.changed_fields).toEqual(['last_name']);
  });

  it('refuses emptying the license (the CHECK would reject it anyway)', async () => {
    const { service } = makeService({
      existing: { doctor_id: 'doc-1', user_id: 'u-doc', first_name: 'A', last_name: 'B', license_number: 'MD-1' },
    });

    await expect(
      service.updateDoctorMe(DOCTOR, { license_number: '  ' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('404s when no profile exists for a read', async () => {
    const { service } = makeService({ existing: null });

    await expect(service.getDoctorMe('u-doc')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('admin update writes the audit with the admin as changed_by', async () => {
    const { service, audit } = makeService({
      existing: { doctor_id: 'doc-1', user_id: 'u-doc', first_name: 'A', last_name: 'B', license_number: 'MD-1' },
    });

    await service.updateDoctorProfileForAdmin(ADMIN, 'u-doc', { first_name: 'Renamed' } as never);

    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('doctor.profile.update');
    expect(call.payload).toMatchObject({ user_id: 'u-doc', changed_by: 'u-admin' });
  });

  it('never writes verification fields from the profile surface', async () => {
    const { service, doctorRepo } = makeService({
      existing: { doctor_id: 'doc-1', user_id: 'u-doc', first_name: 'A', last_name: 'B', license_number: 'MD-1' },
    });

    await service.updateDoctorMe(DOCTOR, {
      first_name: 'X',
      verification_status: 'APPROVED',
      verified_at: new Date(),
    } as never);

    const update = doctorRepo.update.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(Object.keys(update)).toEqual(['first_name']);
  });
});
