import {
  ForbiddenException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import { ConnectionRequestService } from './connectionRequest.service';
import { ConnectionRequestStatus } from '../enums/connection-request-status.enum';
import {
  ConnectionTargetType,
  ConnectionType,
} from '../enums/connection-type.enum';

/**
 * Pharmacy Phase-1 — ConnectionRequestService gates.
 *
 * Pins the security contract of the ONE shared connection credential system
 * (used by both the Patient App and the Pharmacy Panel — never a parallel
 * second system):
 *   - PHARMACY requests are limited to the tiny operational permission
 *     vocabulary (no identity/health permissions — the pharmacy is not a CRM)
 *   - the DOCTOR read-only block is unchanged
 *   - lookup: invalid code → 404 (+ brute-force audit event), expired → 410
 *     (lazily marked EXPIRED), consumed/accepted without an active relationship
 *     → 410; an accepted code may re-grant an existing active relationship,
 *     self-lookup → 403
 */

function buildService() {
  const saved: Record<string, unknown>[] = [];

  const requestRepo = {
    count: jest.fn().mockResolvedValue(0),
    find: jest.fn().mockResolvedValue([]),
    create: jest.fn((entity: Record<string, unknown>) => entity),
    save: jest.fn(async (entity: Record<string, unknown>) => {
      const row = {
        ...entity,
        id: 'req-1',
        created_at: new Date('2026-09-01T00:00:00Z'),
        updated_at: new Date('2026-09-01T00:00:00Z'),
      };
      saved.push(row);
      return row;
    }),
    findOne: jest.fn(),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };

  const auditService = { record: jest.fn().mockResolvedValue(undefined) };

  const codeService = {
    generateCode: jest.fn().mockReturnValue('123456'),
    generateQrRef: jest.fn().mockReturnValue('qr-ref-opaque'),
    hash: jest.fn((v: string) => `hash(${v})`),
  };

  const connectionRepo = { findOne: jest.fn().mockResolvedValue(null) };
  const dataSource = {
    transaction: jest.fn(),
    getRepository: jest.fn(() => connectionRepo),
    query: jest.fn().mockResolvedValue([]),
  };

  const service = new ConnectionRequestService(
    requestRepo as never,
    dataSource as never,
    codeService as never,
    auditService as never,
    { notify: jest.fn(() => Promise.resolve()) } as never,
    { get: jest.fn().mockReturnValue('10') } as never,
  );

  return { service, requestRepo, auditService, codeService, saved, connectionRepo };
}

const PATIENT_ACTOR = {
  account_id: 'patient-account-1',
  person_id: 'patient-person-1',
  person_type: 'patient' as const,
};

describe('ConnectionRequestService — pharmacy type + lookup security gates', () => {
  describe('create() permission vocabulary', () => {
    it('1. accepts a PHARMACY request limited to the operational vocabulary', async () => {
      const { service, requestRepo, saved } = buildService();
      const out = await service.create(
        PATIENT_ACTOR,
        ConnectionType.PHARMACY,
        ConnectionTargetType.PATIENT,
        ['view_prescriptions', 'manage_refills'],
      );
      expect(out.connection_type).toBe(ConnectionType.PHARMACY);
      expect(out.status).toBe(ConnectionRequestStatus.PENDING);
      // plaintext code returned exactly once, only hash persisted
      expect(out.code).toBe('123456');
      expect(saved[0].code_hash).toBe('hash(123456)');
      expect(JSON.stringify(saved[0])).not.toContain('"code":"123456"');
      expect(requestRepo.save).toHaveBeenCalledTimes(1);
    });

    it('2. refuses a PHARMACY request asking for identity/health permissions (no CRM creep)', async () => {
      const { service, auditService } = buildService();
      await expect(
        service.create(
          PATIENT_ACTOR,
          ConnectionType.PHARMACY,
          ConnectionTargetType.PATIENT,
          ['view_profile'],
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: expect.objectContaining({
          error_code: 'CONNECTION_PERMISSION_NOT_ALLOWED',
        }),
      });
      // refused BEFORE any persistence or creation audit
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('3. keeps the DOCTOR read-only block unchanged', async () => {
      const { service } = buildService();
      await expect(
        service.create(
          PATIENT_ACTOR,
          ConnectionType.DOCTOR,
          ConnectionTargetType.PATIENT,
          ['edit_medications'],
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('4. rolls over the oldest pending requests at the cap instead of blocking creation', async () => {
      const { service, requestRepo, saved } = buildService();
      requestRepo.find.mockResolvedValue(
        Array.from({ length: 5 }, (_, index) => ({
          id: `old-${index}`,
          created_at: new Date(2026, 8, index + 1),
        })),
      );
      await expect(
        service.create(
          PATIENT_ACTOR,
          ConnectionType.PHARMACY,
          ConnectionTargetType.PATIENT,
          ['manage_refills'],
        ),
      ).resolves.toMatchObject({
        status: ConnectionRequestStatus.PENDING,
      });
      expect(requestRepo.update).toHaveBeenCalledWith(
        { id: 'old-0' },
        { status: ConnectionRequestStatus.EXPIRED },
      );
      expect(saved).toHaveLength(1);
    });
  });

  describe('lookup() — validate connection credential', () => {
    const ACTOR = { user_id: 'pharmacist-user-1', role: 'pharmacist' as const };

    it('5. an invalid code is 404 and is audited as a failed lookup (brute-force trail)', async () => {
      const { service, requestRepo, auditService } = buildService();
      requestRepo.findOne.mockResolvedValue(null);
      await expect(service.lookup(ACTOR, '000000')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(auditService.record).toHaveBeenCalledWith(
        'CONNECTION_LOOKUP_FAILED',
        'pharmacist-user-1',
        expect.objectContaining({
          metadata: { lookup_type: 'code' },
        }),
      );
    });

    it('6. a valid pending code resolves to non-sensitive metadata only (no PII)', async () => {
      const { service, requestRepo, auditService } = buildService();
      requestRepo.findOne.mockResolvedValue({
        id: 'req-1',
        requester_account_id: 'patient-account-1',
        connection_type: ConnectionType.PHARMACY,
        target_type: ConnectionTargetType.PATIENT,
        requested_permissions: ['manage_refills'],
        expires_at: new Date(Date.now() + 60_000),
        status: ConnectionRequestStatus.PENDING,
      });
      const out = await service.lookup(ACTOR, '123456');
      expect(out.connection_request.id).toBe('req-1');
      expect(out.connection_request.status).toBe(
        ConnectionRequestStatus.PENDING,
      );
      const json = JSON.stringify(out).toLowerCase();
      for (const forbidden of ['phone', 'email', 'national', 'first_name']) {
        expect(json).not.toContain(forbidden);
      }
      expect(auditService.record).toHaveBeenCalledWith(
        'CONNECTION_CODE_USED',
        'pharmacist-user-1',
        expect.objectContaining({ connectionRequestId: 'req-1' }),
      );
    });

    it('7. an expired code is 410 and is lazily marked EXPIRED (audit trail kept)', async () => {
      const { service, requestRepo, auditService } = buildService();
      requestRepo.findOne.mockResolvedValue({
        id: 'req-2',
        requester_account_id: 'patient-account-1',
        expires_at: new Date(Date.now() - 1000),
        status: ConnectionRequestStatus.PENDING,
      });
      await expect(service.lookup(ACTOR, '123456')).rejects.toBeInstanceOf(
        GoneException,
      );
      expect(requestRepo.update).toHaveBeenCalledWith(
        { id: 'req-2' },
        { status: ConnectionRequestStatus.EXPIRED },
      );
      expect(auditService.record).toHaveBeenCalledWith(
        'CONNECTION_EXPIRED',
        'pharmacist-user-1',
        expect.objectContaining({ connectionRequestId: 'req-2' }),
      );
    });

    it('8. replay without an active relationship is 410', async () => {
      const { service, requestRepo } = buildService();
      requestRepo.findOne.mockResolvedValue({
        id: 'req-3',
        requester_account_id: 'patient-account-1',
        requester_person_id: 'patient-person-1',
        expires_at: new Date(Date.now() + 60_000),
        status: ConnectionRequestStatus.ACCEPTED,
        consumed_at: new Date(),
      });
      await expect(service.lookup(ACTOR, '123456')).rejects.toBeInstanceOf(
        GoneException,
      );
    });

    it('9. an accepted code can re-grant an existing active relationship', async () => {
      const { service, requestRepo, connectionRepo } = buildService();
      requestRepo.findOne.mockResolvedValue({
        id: 'req-3',
        requester_account_id: 'patient-account-1',
        requester_person_id: 'patient-person-1',
        connection_type: ConnectionType.PHARMACY,
        target_type: ConnectionTargetType.PATIENT,
        requested_permissions: ['manage_refills'],
        expires_at: new Date(Date.now() + 60_000),
        status: ConnectionRequestStatus.ACCEPTED,
        consumed_at: new Date(),
      });
      connectionRepo.findOne.mockResolvedValue({
        id: 'conn-1',
        status: 'active',
      });
      await expect(service.lookup(ACTOR, '123456')).resolves.toMatchObject({
        connection_request: {
          id: 'req-3',
          status: ConnectionRequestStatus.ACCEPTED,
        },
      });
    });

    it('10. self-lookup is 403 (a patient cannot resolve their own code as acceptor)', async () => {
      const { service, requestRepo } = buildService();
      requestRepo.findOne.mockResolvedValue({
        id: 'req-4',
        requester_account_id: 'patient-account-1',
        expires_at: new Date(Date.now() + 60_000),
        status: ConnectionRequestStatus.PENDING,
      });
      await expect(
        service.lookup(
          { user_id: 'patient-account-1', role: 'patient' },
          '123456',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
