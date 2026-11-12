import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';

import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SupportTicketQueriesService } from './support-ticket-queries.service';

interface RecordedWhere {
  clause: string;
  params?: Record<string, unknown>;
}

interface QueryBuilderStub {
  select: jest.Mock<QueryBuilderStub, [unknown]>;
  where: jest.Mock<QueryBuilderStub, [string]>;
  andWhere: jest.Mock<QueryBuilderStub, [string, Record<string, unknown>?]>;
  orderBy: jest.Mock<QueryBuilderStub, [string, ('ASC' | 'DESC')?]>;
  addOrderBy: jest.Mock<QueryBuilderStub, [string, ('ASC' | 'DESC')?]>;
  take: jest.Mock<QueryBuilderStub, [number]>;
  skip: jest.Mock<QueryBuilderStub, [number]>;
  getManyAndCount: jest.Mock<Promise<[unknown[], number]>, []>;
}

function makeQueryBuilderStub() {
  const andWheres: RecordedWhere[] = [];
  const qb: QueryBuilderStub = {
    select: jest.fn<QueryBuilderStub, [unknown]>(),
    where: jest.fn<QueryBuilderStub, [string]>(),
    andWhere: jest.fn<QueryBuilderStub, [string, Record<string, unknown>?]>(),
    orderBy: jest.fn<QueryBuilderStub, [string, ('ASC' | 'DESC')?]>(),
    addOrderBy: jest.fn<QueryBuilderStub, [string, ('ASC' | 'DESC')?]>(),
    take: jest.fn<QueryBuilderStub, [number]>(),
    skip: jest.fn<QueryBuilderStub, [number]>(),
    getManyAndCount: jest
      .fn<Promise<[unknown[], number]>, []>()
      .mockResolvedValue([[], 0]),
  };
  qb.select.mockReturnValue(qb);
  qb.where.mockReturnValue(qb);
  qb.andWhere.mockImplementation((clause, params) => {
    andWheres.push({ clause, params });
    return qb;
  });
  qb.orderBy.mockReturnValue(qb);
  qb.addOrderBy.mockReturnValue(qb);
  qb.take.mockReturnValue(qb);
  qb.skip.mockReturnValue(qb);
  return { qb, andWheres };
}

function buildService(opts: { staffOrgs?: string[]; mayRead?: boolean } = {}) {
  const { qb, andWheres } = makeQueryBuilderStub();
  const tickets = {
    createQueryBuilder: jest.fn().mockReturnValue(qb),
  };
  const messages = {};
  const participants = {};
  const supportTickets = { authorizeTicket: jest.fn() };
  const policy = {
    staffOrganizationIds: jest.fn().mockResolvedValue(opts.staffOrgs ?? []),
    hasLivePermission: jest.fn().mockResolvedValue(opts.mayRead ?? true),
    allowedActions: jest.fn(),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };

  const service = new SupportTicketQueriesService(
    tickets as never,
    messages as never,
    participants as never,
    supportTickets as never,
    policy as never,
    audit as never,
  );
  return { service, qb, andWheres, policy, audit };
}

describe('SupportTicketQueriesService.listTickets doctor-patient scoping', () => {
  it('scopes non-staff DOCTOR list queries to non-revoked, unexpired, provider_is_eligible doctor_patient connections via user_profiles.patients', async () => {
    const { service, andWheres } = buildService({ staffOrgs: [] });
    const doctor: AuthenticatedUser = {
      sub: 'doc-1',
      user_id: 'doc-1',
      role: UserRole.DOCTOR,
      permissions: [],
    };

    const result = await service.listTickets(doctor, {
      type: 'doctor_patient',
    });

    expect(result).toEqual({ total: 0, page: 1, limit: 50, items: [] });
    const scopeClause = andWheres.find((w) =>
      w.clause.includes('provider_is_eligible'),
    );
    expect(scopeClause).toBeDefined();
    expect(scopeClause?.clause).toContain("t.type = 'doctor_patient'");
    expect(scopeClause?.clause).toContain(
      'JOIN user_profiles.patients p ON p.patient_id = c.target_person_id',
    );
    expect(scopeClause?.clause).toContain('c.revoked_at IS NULL');
    expect(scopeClause?.clause).toContain(
      '(c.expires_at IS NULL OR c.expires_at > now())',
    );
    expect(scopeClause?.clause).toContain(
      'user_profiles.provider_is_eligible(:actor_id, NULL)',
    );
    expect(scopeClause?.params).toEqual({
      actor_id: 'doc-1',
      doctor_conn_type: 'doctor',
      doctor_conn_status: 'active',
    });
  });

  it('never injects doctor connection visibility for PATIENT callers', async () => {
    const { service, andWheres } = buildService({ staffOrgs: [] });
    const patient: AuthenticatedUser = {
      sub: 'pat-1',
      user_id: 'pat-1',
      role: UserRole.PATIENT,
      permissions: [],
    };

    await service.listTickets(patient, {});

    expect(
      andWheres.some((w) => w.clause.includes('provider_is_eligible')),
    ).toBe(false);
    expect(andWheres[0]?.clause).toContain('t.opened_by = :actor_id');
    expect(andWheres[0]?.params).toEqual({ actor_id: 'pat-1' });
  });

  it('keeps support staff inbox strictly staff-org/customer scoped without doctor-connection leakage', async () => {
    const { service, andWheres } = buildService({
      staffOrgs: ['org-1'],
      mayRead: true,
    });
    const staff: AuthenticatedUser = {
      sub: 'staff-1',
      user_id: 'staff-1',
      role: UserRole.SUPPORT,
      permissions: ['support.ticket.read'],
    };

    await service.listTickets(staff, {});

    expect(andWheres[0]?.clause).toContain(
      't.organization_id IN (:...staff_orgs)',
    );
    expect(
      andWheres.some((w) => w.clause.includes('provider_is_eligible')),
    ).toBe(false);
  });

  it('denies staff list queries and writes an audit record when live support.ticket.read permission was revoked', async () => {
    const { service, audit } = buildService({
      staffOrgs: ['org-1'],
      mayRead: false,
    });
    const staff: AuthenticatedUser = {
      sub: 'staff-1',
      user_id: 'staff-1',
      role: UserRole.SUPPORT,
      permissions: ['support.ticket.read'],
    };

    await expect(service.listTickets(staff, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'support.access_denied',
        userId: 'staff-1',
        result: 'denied',
      }),
    );
  });
});
