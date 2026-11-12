import { ForbiddenException } from '@nestjs/common';
import { Repository } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import { Connection } from '../../connection/entities/connection.entity';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { HealthAccessLevel } from '../health-access-level';
import {
  AuthorizationPolicyService,
  HEALTH_ACCESS_DENIED_CODE,
  HealthViewRequest,
} from './authorization-policy.service';

type AuditCall = Omit<Parameters<AuditService['log']>[0], 'payload'> & {
  payload: Record<string, unknown>;
};
const doctor = { sub: 'doc-1', user_id: 'doc-1', role: UserRole.DOCTOR };

function baseParams(
  overrides: Partial<HealthViewRequest> = {},
): HealthViewRequest {
  return {
    actor: doctor,
    targetPatientId: 'patient-9',
    level: HealthAccessLevel.L2,
    reason: 'ongoing treatment review',
    correlationId: 'corr-1',
    ...overrides,
  };
}

describe('AuthorizationPolicyService — minimum-necessary matrix (OPS-015)', () => {
  let connections: {
    find: jest.Mock<Promise<unknown[]>, [{ where?: unknown }]>;
  };
  let audit: { log: jest.Mock<Promise<void>, [AuditCall]> };
  let service: AuthorizationPolicyService;

  beforeEach(() => {
    connections = {
      find: jest.fn<Promise<unknown[]>, [{ where?: unknown }]>(),
    };
    audit = {
      log: jest.fn<Promise<void>, [AuditCall]>().mockResolvedValue(undefined),
    };
    service = new AuthorizationPolicyService(
      connections as unknown as Repository<Connection>,
      audit as unknown as AuditService,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ verification_status: 'APPROVED' }),
      } as never,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ status: 'active', role: 'doctor' }),
      } as never,
      { isEligible: jest.fn().mockResolvedValue(true) } as never,
    );
  });

  it('ALLOWS an L2 view with a reason over an active connection and audits it as allowed', async () => {
    connections.find.mockResolvedValue([
      {
        connection_id: 'c1',
        acceptor_account_id: 'doc-1',
        target_person_id: 'patient-9',
        status: ConnectionStatus.ACTIVE,
        isActive: () => true,
        permissions: [CaregiverPermission.VIEW_MEASUREMENTS],
      },
    ]);

    const decision = await service.requireView(baseParams());

    expect(decision).toEqual({
      allowed: true,
      reasonCode: 'ACTIVE_CONNECTION',
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'health.view' }),
    );
    const payload = audit.log.mock.calls[0][0].payload;
    expect(payload).toMatchObject({
      actor_role: UserRole.DOCTOR,
      level: HealthAccessLevel.L2,
      access_reason: 'ongoing treatment review',
      result: 'allowed',
      reason_code: 'ACTIVE_CONNECTION',
      correlation_id: 'corr-1',
    });
  });

  it('DENIES an L2 view without an access reason (fail closed) with a deny audit', async () => {
    await expect(
      service.requireView(baseParams({ reason: '   ' })),
    ).rejects.toThrow(ForbiddenException);

    const call = audit.log.mock.calls[0][0];
    expect(call.payload.result).toBe('denied');
    expect(call.payload.reason_code).toBe('MISSING_ACCESS_REASON');
    expect(call.entityId).toBe('patient-9');
  });

  it('carries the stable HEALTH_ACCESS_DENIED envelope code on denial', async () => {
    connections.find.mockResolvedValue([]);

    const error = await service
      .requireView(baseParams())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    const body = (error as ForbiddenException).getResponse() as Record<
      string,
      unknown
    >;
    expect(body['error_code']).toBe(HEALTH_ACCESS_DENIED_CODE);
    expect(body['details']).toEqual({
      reason_code: 'NO_ACTIVE_CONNECTION',
    });
  });

  it('DENIES when no connection exists (IDOR: another doctor patient id)', async () => {
    connections.find.mockResolvedValue([]);

    const decision = await service.canView(
      baseParams({ targetPatientId: 'patient-someone-else' }),
    );
    expect(decision).toEqual({
      allowed: false,
      reasonCode: 'NO_ACTIVE_CONNECTION',
    });
    await expect(
      service.requireView(
        baseParams({ targetPatientId: 'patient-someone-else' }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('DENIES a REVOKED connection — access dies with the relationship', async () => {
    // Emulate the DB: the stored row is REVOKED, so a query whose clauses
    // all require status=ACTIVE cannot match it.
    connections.find.mockImplementation(
      ({ where }: { where: Array<Record<string, unknown>> }) =>
        Promise.resolve(
          where.every((clause) => clause['status'] === ConnectionStatus.ACTIVE)
            ? []
            : ([
                {
                  connection_id: 'c1',
                  status: ConnectionStatus.REVOKED,
                },
              ] as unknown as Connection[]),
        ),
    );

    await expect(service.canView(baseParams())).resolves.toEqual({
      allowed: false,
      reasonCode: 'NO_ACTIVE_CONNECTION',
    });
    // The relationship predicate must be part of the QUERY, not post-filtered.
    const whereArg = connections.find.mock.calls[0][0].where as Array<
      Record<string, unknown>
    >;
    expect(whereArg.length).toBeGreaterThan(0);
    for (const clause of whereArg) {
      expect(clause['acceptor_account_id']).toBe('doc-1');
      expect(clause['status']).toBe(ConnectionStatus.ACTIVE);
    }
  });

  it('DENIES when the endpoint permission is not granted on the connection', async () => {
    connections.find.mockResolvedValue([
      {
        connection_id: 'c1',
        status: ConnectionStatus.ACTIVE,
        isActive: () => true,
        permissions: [CaregiverPermission.VIEW_ACTIVITIES],
      },
    ]);

    await expect(
      service.canView(
        baseParams({
          requiredPermission: CaregiverPermission.VIEW_MEASUREMENTS,
        }),
      ),
    ).resolves.toEqual({
      allowed: false,
      reasonCode: 'PERMISSION_NOT_GRANTED',
    });
  });

  it('ALLOWS an L1 view without a reason over an active connection', async () => {
    connections.find.mockResolvedValue([
      {
        connection_id: 'c1',
        status: ConnectionStatus.ACTIVE,
        isActive: () => true,
        permissions: [],
      },
    ]);

    await expect(
      service.requireView(
        baseParams({ level: HealthAccessLevel.L1, reason: undefined }),
      ),
    ).resolves.toEqual({ allowed: true, reasonCode: 'ACTIVE_CONNECTION' });
  });

  it('DENIES a missing target before anything else', async () => {
    await expect(
      service.canView(baseParams({ targetPatientId: '' })),
    ).resolves.toEqual({ allowed: false, reasonCode: 'MISSING_TARGET' });
    expect(connections.find).not.toHaveBeenCalled();
  });

  it('Q15: DENIES (never picks one) when duplicate ACTIVE relationships match — AMBIGUOUS_RELATIONSHIP, audited as denied', async () => {
    const row = {
      connection_id: 'c1',
      status: ConnectionStatus.ACTIVE,
      isActive: () => true,
      permissions: [CaregiverPermission.VIEW_MEASUREMENTS],
    };
    connections.find.mockResolvedValue([row, { ...row, connection_id: 'c2' }]);

    await expect(service.canView(baseParams())).resolves.toEqual({
      allowed: false,
      reasonCode: 'AMBIGUOUS_RELATIONSHIP',
    });
    await expect(service.requireView(baseParams())).rejects.toThrow(
      ForbiddenException,
    );
    const call = audit.log.mock.calls[0][0];
    expect(call.payload.result).toBe('denied');
    expect(call.payload.reason_code).toBe('AMBIGUOUS_RELATIONSHIP');
  });

  it('AUDITS every denied view with the actor identity and no health data in the payload', async () => {
    connections.find.mockResolvedValue([]);

    await service.requireView(baseParams()).catch(() => undefined);

    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('health.view');
    expect(call.userId).toBe('doc-1');
    expect(call.entityType).toBe('health_access');
    const serialized = JSON.stringify(call.payload);
    expect(serialized).not.toMatch(/blood|diagnosis|glucose|pressure/i);
  });
});

describe('F-001 shared clinical authorization live approval', () => {
  it.each(['PENDING', 'REJECTED', 'APPROVED', null])(
    'denies %s before reading patient relationships and records the denial',
    async (status) => {
      const connections = { find: jest.fn() };
      const audit = {
        log: jest.fn<Promise<void>, [AuditCall]>().mockResolvedValue(undefined),
      };
      const service = new AuthorizationPolicyService(
        connections as never,
        audit as never,
        {
          findOne: jest
            .fn()
            .mockResolvedValue(
              status === null ? null : { verification_status: status },
            ),
        } as never,
        {
          findOne: jest
            .fn()
            .mockResolvedValue({ status: 'active', role: 'doctor' }),
        } as never,
        { isEligible: jest.fn().mockResolvedValue(false) } as never,
      );
      await expect(service.requireView(baseParams())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(connections.find).not.toHaveBeenCalled();
      expect(audit.log.mock.calls[0][0].payload).toMatchObject({
        reason_code: 'PROFESSIONAL_VERIFICATION_REQUIRED',
        result: 'denied',
      });
    },
  );
});
