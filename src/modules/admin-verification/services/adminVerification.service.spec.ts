import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

import { AdminVerificationService } from './adminVerification.service';
import { UserRole } from '../../auth/enums/user-role.enum';

/**
 * OPS-014 — the decision rules: only PENDING cases move, a rejection carries
 * a reason, nobody decides their own case, and every decision audits its
 * roadmap event with the actor attached.
 */
const ADMIN = { sub: 'u-admin', user_id: 'u-admin', role: UserRole.ADMIN };

function makeService(
  params: {
    doctor?: Record<string, unknown> | null;
    pharmacy?: Record<string, unknown> | null;
    ownerUserIds?: Record<string, string>;
  } = {},
) {
  const doctors = {
    find: jest.fn(async () => []),
    findOne: jest.fn(async (args: { where: { doctor_id?: string } }) =>
      params.doctor === undefined
        ? {
            doctor_id: 'doc-1',
            user_id: 'u-doc',
            first_name: 'Sara',
            last_name: 'Ahmadi',
            license_number: 'MD-1',
            verification_status: 'PENDING',
            verified_at: null,
            verified_note: null,
          }
        : params.doctor,
    ),
    update: jest.fn() as jest.Mock,
  };
  doctors.update.mockImplementation(async () => undefined);
  const pharmacies = {
    find: jest.fn(async () => []),
    findOne: jest.fn(async (args: { where: { pharmacy_id?: string } }) =>
      params.pharmacy === undefined
        ? {
            pharmacy_id: 'rx-1',
            owner_pharmacist_id: 'ph-1',
            name: 'YARA Pharmacy',
            license_number: 'PH-1',
            verification_status: 'PENDING',
            verified_at: null,
            verified_note: null,
          }
        : params.pharmacy,
    ),
    update: jest.fn(async () => undefined),
  };
  const pharmacists = {
    createQueryBuilder: () => ({
      select: () => ({
        where: () => ({
          getRawMany: async () =>
            Object.entries(params.ownerUserIds ?? { 'ph-1': 'u-owner' }).map(
              ([pharmacist_id, user_id]) => ({ pharmacist_id, user_id }),
            ),
        }),
      }),
    }),
  };
  const audit = { log: jest.fn() as jest.Mock };
  const notifications = { create: jest.fn(async () => []) as jest.Mock };

  const service = new AdminVerificationService(
    doctors as never,
    pharmacies as never,
    pharmacists as never,
    audit as never,
    notifications as never,
  );

  return { service, doctors, pharmacies, audit, notifications };
}

describe('AdminVerificationService (OPS-014)', () => {
  describe('listQueue — ADM-017 Type filter (server-side narrowing)', () => {
    it('without entity_type queries BOTH kinds', async () => {
      const { service, doctors, pharmacies } = makeService();
      const out = await service.listQueue('PENDING');
      expect(doctors.find).toHaveBeenCalledWith({
        where: { verification_status: 'PENDING' },
      });
      expect(pharmacies.find).toHaveBeenCalledWith({
        where: { verification_status: 'PENDING' },
      });
      expect(out.total).toBe(0);
    });

    it('entity_type=doctor queries ONLY doctors', async () => {
      const { service, doctors, pharmacies } = makeService();
      await service.listQueue('PENDING', 'doctor');
      expect(doctors.find).toHaveBeenCalled();
      expect(pharmacies.find).not.toHaveBeenCalled();
    });

    it('entity_type=pharmacy queries ONLY pharmacies', async () => {
      const { service, doctors, pharmacies } = makeService();
      await service.listQueue('APPROVED', 'pharmacy');
      expect(pharmacies.find).toHaveBeenCalledWith({
        where: { verification_status: 'APPROVED' },
      });
      expect(doctors.find).not.toHaveBeenCalled();
    });
  });

  it('approves a PENDING doctor case: stamps, audits org.verify.approve, notifies the doctor', async () => {
    const { service, doctors, audit, notifications } = makeService();

    const result = await service.decide(
      'doctor',
      'doc-1',
      'APPROVED',
      'ok',
      ADMIN,
    );

    expect(result.verification_status).toBe('APPROVED');
    expect(result.verified_by).toBe('u-admin');
    const patch = doctors.update.mock.calls[0][1] as unknown as Record<
      string,
      unknown
    >;
    expect(patch).toMatchObject({
      verification_status: 'APPROVED',
      verified_by: 'u-admin',
    });
    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('org.verify.approve');
    expect(call.payload).toMatchObject({
      entity_type: 'doctor',
      decision: 'APPROVED',
      decided_by: 'u-admin',
    });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'u-doc' }),
    );
  });

  it('rejects only with a reason', async () => {
    const { service } = makeService();

    await expect(
      service.decide('doctor', 'doc-1', 'REJECTED', undefined, ADMIN),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.decide(
        'doctor',
        'doc-1',
        'REJECTED',
        'license not verifiable',
        ADMIN,
      ),
    ).resolves.toMatchObject({
      verification_status: 'REJECTED',
      verified_note: 'license not verifiable',
    });
  });

  it('forbids deciding your own case (stable SELF_APPROVAL_FORBIDDEN)', async () => {
    const { service, doctors } = makeService({
      doctor: {
        doctor_id: 'doc-1',
        user_id: 'u-admin',
        first_name: 'Self',
        last_name: 'Case',
        license_number: 'MD-9',
        verification_status: 'PENDING',
        verified_at: null,
        verified_note: null,
      },
    });

    const error = await service
      .decide('doctor', 'doc-1', 'APPROVED', undefined, ADMIN)
      .catch((e: ForbiddenException) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({
      error_code: 'SELF_APPROVAL_FORBIDDEN',
    });
    expect(doctors.update).not.toHaveBeenCalled();
  });

  it('refuses re-deciding a case that is not PENDING (decisions are final)', async () => {
    const { service, doctors } = makeService({
      doctor: {
        doctor_id: 'doc-1',
        user_id: 'u-doc',
        first_name: 'A',
        last_name: 'B',
        license_number: 'MD-1',
        verification_status: 'APPROVED',
        verified_at: new Date(),
        verified_note: null,
      },
    });

    await expect(
      service.decide('doctor', 'doc-1', 'REJECTED', 'changed my mind', ADMIN),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(doctors.update).not.toHaveBeenCalled();
  });

  it('resolves the pharmacy owner through the pharmacist chain and audits org.verify.reject', async () => {
    const { service, audit, notifications } = makeService();

    const result = await service.decide(
      'pharmacy',
      'rx-1',
      'REJECTED',
      'license expired',
      ADMIN,
    );

    expect(result.verification_status).toBe('REJECTED');
    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('org.verify.reject');
    expect(call.payload).toMatchObject({
      entity_type: 'pharmacy',
      decision: 'REJECTED',
    });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'u-owner' }),
    );
  });

  it('404s an unknown case', async () => {
    const { service } = makeService({ doctor: null });

    await expect(
      service.decide('doctor', 'doc-404', 'APPROVED', undefined, ADMIN),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
