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
 *   - duplicate ACTIVE connection of the same type is refused (replay of a
 *     second accept cannot create a second connection)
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

function buildService(opts: {
  accepted?: Record<string, unknown>;
  existingConnection?: unknown;
  rows?: unknown[];
  total?: number;
} = {}) {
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
    save: jest.fn(async (row: Record<string, unknown>) => {
      const withId = { id: 'conn-1', ...row };
      savedRows.push(withId);
      return withId;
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
      .mockResolvedValue([opts.rows ?? [], opts.total ?? (opts.rows ?? []).length]),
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
    getPatientIdsByUserIds: jest.fn(async () => new Map<string, string>()),
  };

  const service = new ConnectionService(
    connectionRepo as never,
    requestService as never,
    auditService as never,
    dataSource as never,
    connectionQuery as never,
    { notify: jest.fn(() => Promise.resolve()) } as never,
  );

  return {
    service,
    savedRows,
    manager,
    listQb,
    auditService,
    requestService,
    connectionQuery,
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
      accepted: acceptedRequest({ connection_type: ConnectionType.CAREGIVER, requested_permissions: ['view_medications'] }),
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

  it('3. duplicate ACTIVE connection of the same type is refused (a replayed accept creates nothing)', async () => {
    const { service, savedRows, manager } = buildService({
      existingConnection: { id: 'conn-0', status: ConnectionStatus.ACTIVE },
    });
    await expect(
      service.acceptRequest({
        requestId: 'req-1',
        acceptorAccountId: 'pharmacist-user-1',
        acceptorPersonId: 'pharmacist-user-1',
        acceptorPersonType: 'pharmacist',
        permissions: ['manage_refills'],
        pharmacyId: PHARMACY_A,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(manager.save).not.toHaveBeenCalled();
    expect(savedRows).toHaveLength(0);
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
