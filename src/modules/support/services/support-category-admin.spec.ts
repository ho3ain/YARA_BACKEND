import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import { SupportCategoryAdminService } from './support-category-admin.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * OPS-054 unit gate — the admin support management service: the LIVE
 * membership policy (platform admin OK; support-team supervisor OK; AGENT
 * and stranger 403 deny-audited), the canonical-table CRUD semantics
 * (duplicate slug → 409; self-parent → 409), deny-auditing, and REAL
 * workload aggregates (server GROUP BY — no client math anywhere).
 */

const actor = (over: Partial<AuthenticatedUser> = {}) =>
  ({
    user_id: 'actor-1',
    permissions: ['support.category.manage'],
    ...over,
  }) as AuthenticatedUser;

type Membership = {
  organization_id: string;
  role_in_org: string;
  ended_at: Date | null;
};

function buildService(
  opts: {
    accountRole?: string | null;
    memberships?: Membership[];
    orgKind?: string | null;
    categories?: Map<string, Record<string, unknown>>;
    workloadRows?: Array<{ assignee_id: string; open_count: string }>;
  } = {},
) {
  const auditLog = jest.fn().mockResolvedValue(undefined);
  const savedRows: Record<string, unknown>[] = [];

  const users = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        opts.accountRole === undefined
          ? { user_id: 'actor-1', role: 'admin', status: 'active' }
          : opts.accountRole
            ? { user_id: 'actor-1', role: opts.accountRole, status: 'active' }
            : null,
      ),
  };
  const members = {
    find: jest.fn().mockResolvedValue(opts.memberships ?? []),
  };
  const organizations = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        opts.orgKind === undefined
          ? { org_id: 'org-1', kind: 'support_team' }
          : opts.orgKind
            ? { org_id: 'org-1', kind: opts.orgKind }
            : null,
      ),
  };

  const listQb: Record<string, jest.Mock> = {};
  for (const m of ['select', 'orderBy']) listQb[m] = jest.fn().mockReturnThis();
  listQb.getMany = jest
    .fn()
    .mockResolvedValue([
      { id: 'c-1', slug: 'account', name_fa: 'حساب', enabled: true },
    ]);

  const workloadQb: Record<string, jest.Mock> = {};
  for (const m of ['select', 'addSelect', 'where', 'andWhere', 'groupBy'])
    workloadQb[m] = jest.fn().mockReturnThis();
  const getRawMany = jest.fn().mockResolvedValue(opts.workloadRows ?? []);
  workloadQb.getRawMany = getRawMany;

  const categories = {
    createQueryBuilder: jest.fn(() => listQb),
    findOne: jest.fn((args: { where: { id?: string } }) =>
      Promise.resolve(opts.categories?.get(args.where.id ?? '') ?? null),
    ),
    create: jest.fn((row: Record<string, unknown>) => row),
    save: jest.fn((row: Record<string, unknown>) => {
      if (row.slug === 'dup') {
        // A REAL QueryFailedError so the service's instanceof probe holds.
        const err = new (
          QueryFailedError as new (...args: unknown[]) => QueryFailedError
        )(
          'duplicate key',
          undefined,
          'INSERT INTO communication.support_categories',
        );
        Object.assign(err, {
          driverError: {
            code: '23505',
            constraint: 'UQ_support_categories_slug',
          },
        });
        return Promise.reject(err);
      }
      savedRows.push(row);
      return Promise.resolve({ id: 'c-new', enabled: true, ...row });
    }),
  };
  const conversations = {
    createQueryBuilder: jest.fn(() => workloadQb),
  };

  const service = new SupportCategoryAdminService(
    categories as never,
    members as never,
    organizations as never,
    users as never,
    conversations as never,
    { log: auditLog } as never,
  );
  return { service, auditLog, savedRows, getRawMany };
}

describe('SupportCategoryAdminService — policy (OPS-054)', () => {
  it('platform admin passes the live membership policy', async () => {
    const { service } = buildService({ accountRole: 'admin' });
    await expect(service.listAll(actor())).resolves.toBeTruthy();
  });

  it('SUPER-ADMIN FOUNDATION: super_admin is a platform admin on the same official footing (no membership needed, no bypass invented)', async () => {
    const { service } = buildService({ accountRole: 'super_admin' });
    await expect(service.listAll(actor())).resolves.toBeTruthy();
  });

  it('an ACTIVE support-team SUPERVISOR passes', async () => {
    const { service } = buildService({
      accountRole: 'support',
      memberships: [
        { organization_id: 'org-1', role_in_org: 'supervisor', ended_at: null },
      ],
      orgKind: 'support_team',
    });
    await expect(service.listAll(actor())).resolves.toBeTruthy();
  });

  it('an AGENT (non-supervisor) is 403 AND deny-audited — even with the grant', async () => {
    const { service, auditLog } = buildService({
      accountRole: 'support',
      memberships: [
        { organization_id: 'org-1', role_in_org: 'agent', ended_at: null },
      ],
      orgKind: 'support_team',
    });
    await expect(service.listAll(actor())).rejects.toThrow(ForbiddenException);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'support.access_denied',
        result: 'denied',
      }),
    );
  });

  it('an ended supervisor membership is NOT honored (fail-closed)', async () => {
    const { service } = buildService({
      accountRole: 'support',
      memberships: [
        {
          organization_id: 'org-1',
          role_in_org: 'supervisor',
          ended_at: new Date(),
        },
      ],
      orgKind: 'support_team',
    });
    await expect(service.listAll(actor())).rejects.toThrow(ForbiddenException);
  });

  it('an unknown account fails closed', async () => {
    const { service } = buildService({ accountRole: null });
    await expect(service.listAll(actor())).rejects.toThrow(ForbiddenException);
  });
});

describe('SupportCategoryAdminService — CRUD on the canonical table', () => {
  it('create audits support.category.created', async () => {
    const { service, auditLog } = buildService();
    await service.create(actor(), { slug: 'billing', name_fa: 'صورتحساب' });
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'support.category.created' }),
    );
  });

  it('a duplicate slug surfaces as 409 SUPPORT_CATEGORY_DUPLICATE', async () => {
    const { service } = buildService();
    await expect(
      service.create(actor(), { slug: 'dup', name_fa: 'تکراری' }),
    ).rejects.toThrow(ConflictException);
  });

  it('update audits support.category.updated; unknown parent 404; self-parent 409', async () => {
    const categories = new Map<string, Record<string, unknown>>([
      ['c-1', { id: 'c-1', slug: 'account', name_fa: 'حساب', enabled: true }],
      [
        'c-parent',
        { id: 'c-parent', slug: 'p', name_fa: 'والد', enabled: true },
      ],
    ]);
    const { service, auditLog } = buildService({ categories });
    await service.update(actor(), 'c-1', { enabled: false });
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'support.category.updated' }),
    );

    await expect(
      service.update(actor(), 'c-1', { parent_id: 'c-missing' }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.update(actor(), 'c-1', { parent_id: 'c-1' }),
    ).rejects.toThrow(ConflictException);
  });

  it('an unknown category is 404 on update', async () => {
    const { service } = buildService();
    await expect(
      service.update(actor(), 'c-none', { enabled: false }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('SupportCategoryAdminService — workload (authoritative counts)', () => {
  it('groups REAL open-ticket counts per assignee server-side', async () => {
    const { service, getRawMany } = buildService({
      workloadRows: [
        { assignee_id: 'a-1', open_count: '4' },
        { assignee_id: 'a-2', open_count: '0' },
      ],
    });
    const result = await service.workload(actor(), 'org-1');
    expect(result).toEqual({
      items: [
        { assignee_id: 'a-1', open_count: 4 },
        { assignee_id: 'a-2', open_count: 0 },
      ],
    });
    expect(getRawMany).toHaveBeenCalled();
  });

  it('a non-support_team org is 404 (never fabricated workload)', async () => {
    const { service } = buildService({ orgKind: 'pharmacy' });
    await expect(service.workload(actor(), 'org-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('an unknown org is 404', async () => {
    const { service } = buildService({ orgKind: null });
    await expect(service.workload(actor(), 'org-1')).rejects.toThrow(
      NotFoundException,
    );
  });
});
