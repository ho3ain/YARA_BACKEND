import { ForbiddenException } from '@nestjs/common';
import { ConnectionService } from './connection.service';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';
import { ConnectionRequestStatus } from '../enums/connection-request-status.enum';

/**
 * Pharmacy Phase-1 — ConnectionService.
 *
 * Pins:
 *   - PHARMACY accepts persist the membership pharmacy id (tenant-isolation
 *     anchor) while every other type keeps pharmacy_id NULL (no rewrite of
 *     the caregiver/doctor semantics)
 *   - an already-active connection is re-granted without creating a duplicate
 *     connection; permissions are refreshed from the locked request
 *   - listByPharmacy is scoped to the resolved pharmacy ONLY and projects a
 *     safe shape: opaque short patient ref + metadata, never identity data
 */

const PHARMACY_A = 'aaaaaaaa-1111-1111-1111-111111111111';

function acceptedRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: 'req-1',
    requester_account_id: 'patient-account-1',
    requester_person_id: 'patient-person-1',
    connection_type: ConnectionType.PHARMACY,
    requested_permissions: ['view_prescriptions', 'manage_refills'],
    expires_at: new Date(Date.now() + 60_000),
    status: ConnectionRequestStatus.ACCEPTED,
    consumed_at: new Date(),
    ...overrides,
  };
}

function buildService(
  opts: {
    accepted?: Record<string, unknown>;
    existingConnection?: unknown;
    rows?: unknown[];
    total?: number;
  } = {},
) {
  const savedRows: Record<string, unknown>[] = [];

  const requestService = {
    acceptInTransaction: jest
      .fn()
      .mockResolvedValue(opts.accepted ?? acceptedRequest()),
  };

  const auditService = { record: jest.fn().mockResolvedValue(undefined) };

  const manager = {
    findOne: jest.fn().mockResolvedValue(opts.existingConnection ?? null),
    create: jest.fn((_entity: unknown, row: Record<string, unknown>) => row),
    save: jest.fn((row: Record<string, unknown>) => {
      const withId = { id: 'conn-1', ...row };
      savedRows.push(withId);
      return Promise.resolve(withId);
    }),
  };

  const listQb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(opts.rows ?? []),
    getManyAndCount: jest
      .fn()
      .mockResolvedValue([
        opts.rows ?? [],
        opts.total ?? (opts.rows ?? []).length,
      ]),
  };

  const connectionRepo = {
    createQueryBuilder: jest.fn(() => listQb),
  };

  const dataSource = {
    transaction: jest.fn(async (fn: (m: unknown) => Promise<unknown>) =>
      fn(manager),
    ),
    getRepository: jest.fn(() => ({ createQueryBuilder: () => listQb })),
  };

  // Phase-2: the patient_id bridge used by the pharmacy projection.
  const connectionQuery = {
    getPatientIdsByUserIds: jest.fn(() =>
      Promise.resolve(new Map<string, string>()),
    ),
  };

  const providerAuthority = {
    within: jest.fn().mockResolvedValue(true),
  };

  const service = new ConnectionService(
    connectionRepo as never,
    requestService as never,
    auditService as never,
    dataSource as never,
    connectionQuery as never,
    { notify: jest.fn(() => Promise.resolve()) } as never,
    providerAuthority as never,
  );

  return {
    service,
    savedRows,
    manager,
    listQb,
    auditService,
    requestService,
    connectionQuery,
    providerAuthority,
  };
}

describe('ConnectionService — pharmacy scoping + safe projection', () => {
  it('1. a PHARMACY accept pins the connection to the acceptor membership pharmacy and keeps the requested permissions', async () => {
    const { service, savedRows, auditService } = buildService();
    await service.acceptRequest({
      requestId: 'req-1',
      acceptorAccountId: 'pharmacist-user-1',
      acceptorPersonId: 'pharmacist-user-1',
      acceptorPersonType: 'pharmacist',
      permissions: ['view_prescriptions', 'manage_refills'],
      pharmacyId: PHARMACY_A,
    });

    expect(savedRows).toHaveLength(1);
    expect(savedRows[0]).toMatchObject({
      connection_type: ConnectionType.PHARMACY,
      pharmacy_id: PHARMACY_A,
      permissions: ['view_prescriptions', 'manage_refills'],
      status: ConnectionStatus.ACTIVE,
      target_person_id: 'patient-person-1',
    });
    expect(auditService.record).toHaveBeenCalledWith(
      'CONNECTION_ACCEPTED',
      'pharmacist-user-1',
      expect.objectContaining({ connectionId: 'conn-1' }),
      expect.anything(),
    );
  });

  it('2. a non-PHARMACY accept keeps pharmacy_id NULL (caregiver semantics untouched)', async () => {
    const { service, savedRows } = buildService({
      accepted: acceptedRequest({
        connection_type: ConnectionType.CAREGIVER,
        requested_permissions: ['view_medications'],
      }),
    });
    await service.acceptRequest({
      requestId: 'req-1',
      acceptorAccountId: 'caregiver-user-1',
      acceptorPersonId: 'caregiver-user-1',
      acceptorPersonType: 'caregiver',
      permissions: ['view_medications'],
    });
    expect(savedRows[0]).toMatchObject({
      connection_type: ConnectionType.CAREGIVER,
      pharmacy_id: null,
    });
  });

  it('3. an already-active connection is re-granted without creating a duplicate', async () => {
    const { service, savedRows, manager } = buildService({
      accepted: acceptedRequest({ requested_permissions: ['manage_refills'] }),
      existingConnection: { id: 'conn-0', status: ConnectionStatus.ACTIVE },
    });
    const result = await service.acceptRequest({
      requestId: 'req-1',
      acceptorAccountId: 'pharmacist-user-1',
      acceptorPersonId: 'pharmacist-user-1',
      acceptorPersonType: 'pharmacist',
      permissions: ['manage_refills'],
      pharmacyId: PHARMACY_A,
    });
    expect(result).toMatchObject({
      id: 'conn-0',
      status: ConnectionStatus.ACTIVE,
      permissions: ['manage_refills'],
      pharmacy_id: PHARMACY_A,
    });
    expect(manager.create).not.toHaveBeenCalled();
    expect(manager.save).toHaveBeenCalledTimes(1);
    expect(savedRows).toHaveLength(1);
  });

  it('4. listByPharmacy queries ONLY the resolved pharmacy + PHARMACY type, ordered and bounded', async () => {
    const { service, listQb } = buildService();
    await service.listByPharmacy(PHARMACY_A);
    expect(listQb.where).toHaveBeenCalledWith('c.pharmacy_id = :pharmacyId', {
      pharmacyId: PHARMACY_A,
    });
    expect(listQb.andWhere).toHaveBeenCalledWith('c.connection_type = :type', {
      type: ConnectionType.PHARMACY,
    });
    expect(listQb.take).toHaveBeenCalledWith(50);
    expect(listQb.skip).toHaveBeenCalledWith(0);
  });

  it('5. listByPharmacy caps the limit and projects a SAFE shape — opaque patient ref, counts, timestamps, no identity data', async () => {
    const created = new Date('2026-09-02T08:00:00Z');
    const { service, listQb, connectionQuery } = buildService({
      rows: [
        {
          id: 'conn-1',
          target_person_id: '12345678-90ab-cdef-1234-567890ab1234',
          connection_type: ConnectionType.PHARMACY,
          status: ConnectionStatus.ACTIVE,
          permissions: ['view_prescriptions', 'manage_refills'],
          created_at: created,
          revoked_at: null,
        },
      ],
    });
    connectionQuery.getPatientIdsByUserIds.mockResolvedValue(
      new Map([
        [
          '12345678-90ab-cdef-1234-567890ab1234',
          'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        ],
      ]),
    );
    const out = await service.listByPharmacy(PHARMACY_A, { limit: 999 });
    expect(listQb.take).toHaveBeenCalledWith(100);
    expect(out.items).toEqual([
      {
        id: 'conn-1',
        patient_ref: '90ab1234', // last 8 hex chars of the UUID — opaque, not identity
        // Phase-2: the canonical patient subject id (patients.patient_id),
        // bridged server-side — still pseudonymous, NOT identity data.
        patient_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        connection_type: 'pharmacy',
        status: 'active',
        permissions_count: 2,
        created_at: created.toISOString(),
        revoked_at: null,
      },
    ]);
    expect(out.total).toBe(1);
    expect(out.page).toBe(1);
    expect(out.limit).toBe(100);
    const json = JSON.stringify(out).toLowerCase();
    for (const forbidden of [
      'first_name',
      'last_name',
      'phone',
      'email',
      'national',
      'address',
      '12345678-90ab-cdef-1234-567890ab1234',
    ]) {
      expect(json).not.toContain(forbidden);
    }
  });

  it('6. listByPharmacy threads the status filter when provided', async () => {
    const { service, listQb } = buildService();
    await service.listByPharmacy(PHARMACY_A, {
      status: ConnectionStatus.REVOKED,
    });
    expect(listQb.andWhere).toHaveBeenCalledWith('c.status = :status', {
      status: ConnectionStatus.REVOKED,
    });
  });

  it('7. PHR Phase-4: page/limit are real server-side pagination (skip/take) and the envelope echoes total/page/limit', async () => {
    const { service, listQb } = buildService({ rows: [], total: 23 });
    const out = await service.listByPharmacy(PHARMACY_A, {
      page: 3,
      limit: 10,
    });
    expect(listQb.take).toHaveBeenCalledWith(10);
    expect(listQb.skip).toHaveBeenCalledWith(20);
    expect(out).toEqual({ items: [], total: 23, page: 3, limit: 10 });
  });
});

describe('ConnectionService.extendAccess — owner-only extension', () => {
  const OWNER = 'owner-person';
  const FUTURE = new Date(Date.now() + 5 * 86_400_000);

  function build(existing: Record<string, unknown> | null) {
    const auditService = { record: jest.fn().mockResolvedValue(undefined) };
    const repo = {
      findOne: jest.fn().mockResolvedValue(existing),
      save: jest.fn((row: Record<string, unknown>) => Promise.resolve(row)),
    };
    const manager = { getRepository: jest.fn(() => repo) };
    const service = new ConnectionService(
      {} as never,
      {} as never,
      auditService as never,
      {
        transaction: jest.fn(async (fn: (m: unknown) => Promise<unknown>) =>
          fn(manager),
        ),
      } as never,
      {} as never,
      { notify: jest.fn(() => Promise.resolve()) } as never,
      { within: jest.fn().mockResolvedValue(true) } as never,
    );
    return { service, repo, auditService };
  }

  function conn(overrides: Record<string, unknown> = {}) {
    return {
      id: 'conn-1',
      target_person_id: OWNER,
      acceptor_account_id: 'companion-account',
      status: ConnectionStatus.ACTIVE,
      revoked_at: null,
      expires_at: FUTURE,
      ...overrides,
    };
  }

  it('extends from the current expiry, audits and returns the saved row', async () => {
    const { service, repo, auditService } = build(conn());
    const saved = await service.extendAccess(
      'conn-1',
      'owner-account',
      OWNER,
      30,
    );
    const expected = FUTURE.getTime() + 30 * 86_400_000;
    expect((saved.expires_at as Date).getTime()).toBe(expected);
    expect(repo.save).toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(
      'CONNECTION_ACCESS_EXTENDED',
      'owner-account',
      expect.objectContaining({ connectionId: 'conn-1' }),
      expect.anything(),
    );
  });

  it('an expired window extends from now, never resurrecting lost days', async () => {
    const past = new Date(Date.now() - 2 * 86_400_000);
    const { service } = build(conn({ expires_at: past }));
    const before = Date.now();
    const saved = await service.extendAccess(
      'conn-1',
      'owner-account',
      OWNER,
      7,
    );
    const newExpiry = (saved.expires_at as Date).getTime();
    expect(newExpiry).toBeGreaterThanOrEqual(before + 7 * 86_400_000);
    expect(newExpiry).toBeLessThan(before + 7 * 86_400_000 + 5_000);
  });

  it('refuses non-owners, revoked relationships and permanent access', async () => {
    await expect(
      build(conn()).service.extendAccess('conn-1', 'x', 'someone-else', 30),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      build(
        conn({ status: ConnectionStatus.REVOKED, revoked_at: new Date() }),
      ).service.extendAccess('conn-1', 'x', OWNER, 30),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      build(conn({ expires_at: null })).service.extendAccess(
        'conn-1',
        'x',
        OWNER,
        30,
      ),
    ).rejects.toThrow('no expiry');
  });
});

describe('F-001 transactional doctor acceptance boundary', () => {
  it.each(['PENDING', 'REJECTED', null])(
    'denies %s canonical approval in service-only calls without creating a connection',
    async (status) => {
      const f = buildService({
        accepted: acceptedRequest({
          connection_type: ConnectionType.DOCTOR,
          requested_permissions: ['view_measurements'],
        }),
      });
      f.manager.findOne
        .mockResolvedValueOnce({ status: 'active', role: 'doctor' })
        .mockResolvedValueOnce(
          status === null ? null : { verification_status: status },
        );
      await expect(
        f.service.acceptRequest({
          requestId: 'req-1',
          acceptorAccountId: 'doctor-user',
          acceptorPersonId: 'doctor-profile',
          acceptorPersonType: 'doctor',
        } as never),
      ).rejects.toThrow('PROFESSIONAL_VERIFICATION_REQUIRED');
      expect(f.manager.save).not.toHaveBeenCalled();
      expect(f.auditService.record).not.toHaveBeenCalled();
    },
  );
  it('denies an activity-cancelled or canonically ineligible doctor or pharmacist even if legacy status is APPROVED', async () => {
    for (const [type, personType] of [
      [ConnectionType.DOCTOR, 'doctor'],
      [ConnectionType.PHARMACY, 'pharmacist'],
    ] as const) {
      const f = buildService({
        accepted: acceptedRequest({
          connection_type: type,
          requested_permissions:
            type === ConnectionType.DOCTOR
              ? ['view_measurements']
              : ['view_prescriptions'],
        }),
      });
      f.providerAuthority.within.mockResolvedValueOnce(false);
      await expect(
        f.service.acceptRequest({
          requestId: 'req-1',
          acceptorAccountId: `${personType}-user`,
          acceptorPersonId: `${personType}-profile`,
          acceptorPersonType: personType,
          permissions: [],
          ...(type === ConnectionType.PHARMACY
            ? { pharmacyId: PHARMACY_A }
            : {}),
        }),
      ).rejects.toThrow('PROFESSIONAL_VERIFICATION_REQUIRED');
      expect(f.manager.save).not.toHaveBeenCalled();
      expect(f.auditService.record).not.toHaveBeenCalled();
    }
  });
  it('accepts an approved active doctor without removing the existing relationship permission checks', async () => {
    const f = buildService({
      accepted: acceptedRequest({
        connection_type: ConnectionType.DOCTOR,
        requested_permissions: ['view_measurements'],
      }),
    });
    f.manager.findOne
      .mockResolvedValueOnce({ status: 'active', role: 'doctor' })
      .mockResolvedValueOnce({ verification_status: 'APPROVED' })
      .mockResolvedValueOnce(null);
    await expect(
      f.service.acceptRequest({
        requestId: 'req-1',
        acceptorAccountId: 'doctor-user',
        acceptorPersonId: 'doctor-profile',
        acceptorPersonType: 'doctor',
      } as never),
    ).resolves.toMatchObject({ connection_type: 'doctor', pharmacy_id: null });
    expect(f.savedRows).toHaveLength(1);
  });
});
