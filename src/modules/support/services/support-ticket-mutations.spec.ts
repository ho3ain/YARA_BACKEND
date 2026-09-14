import { BadRequestException } from '@nestjs/common';

import { SupportTicketMutationsService } from './support-ticket-mutations.service';
import { SupportTicketsService } from './support-tickets.service';
import { AuditService } from '../../audit/services/audit.service';
import { ConfigService } from '@nestjs/config';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import type { ChatConversation } from '../../../entities/communication/chat-conversation.entity';

/**
 * OPS-043 unit gate — assignment can NEVER be an access-granting primitive
 * (target must be an active member of THIS org with an eligible role),
 * categories must exist and be enabled, and the field-mutation path is
 * structurally incapable of writing status (TicketStateMachineService owns
 * status — the foundation spec holds that invariant source-wide).
 */

const ticket = (over: Partial<ChatConversation> = {}) =>
  ({
    conversation_id: 't-1',
    organization_id: 'org-A',
    opened_by: 'customer-1',
    status: 'OPEN',
    priority: 'NORMAL',
    category_id: 'cat-1',
    assignee_id: null,
    escalated: false,
    ...over,
  }) as ChatConversation;

/** Recorded update-builder payloads (typed — no unsafe mock reach-through). */
interface SetPatch {
  [key: string]: unknown;
}
interface InsertRow {
  entity: unknown;
  row: Record<string, unknown>;
}

interface SetupOpts {
  targetUser?: { user_id: string; status: string } | null;
  targetMembership?: { role_in_org: string } | null;
  category?: { id: string; enabled: boolean; slug: string } | null;
  locked?: ChatConversation | null;
}

const setup = (opts: SetupOpts = {}) => {
  const authorize = jest.fn().mockResolvedValue({
    ticket: ticket(),
    decision: { allowed: true, customerScope: false, staff: true },
  });

  const setCalls: SetPatch[] = [];
  interface UpdateBuilder {
    update(): unknown;
    set(patch: SetPatch): unknown;
    where(...args: unknown[]): unknown;
    execute(): Promise<{ affected: number }>;
  }
  const updateBuilder: UpdateBuilder = {
    update: () => updateBuilder,
    set: (patch) => {
      setCalls.push(patch);
      return updateBuilder;
    },
    where: () => updateBuilder,
    execute: () => Promise.resolve({ affected: 1 }),
  };
  const lockBuilder = {
    setLock: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest
      .fn()
      .mockResolvedValue(
        opts.locked === undefined
          ? ticket({ updated_at: new Date() })
          : opts.locked,
      ),
  };
  const insertedRows: InsertRow[] = [];
  // OPS-047: the idempotency record goes through a query-builder insert on
  // ApiIdempotencyKey INSIDE the transaction — routed to its own builder.
  const idemQb = {
    insert: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ identifiers: [] }),
  };
  const idemRepo = { createQueryBuilder: () => idemQb };
  const em = {
    getRepository: jest.fn((entity: unknown) =>
      entity === ApiIdempotencyKey
        ? idemRepo
        : { createQueryBuilder: () => lockBuilder },
    ),
    createQueryBuilder: jest.fn((entity?: unknown) =>
      entity === ApiIdempotencyKey ? idemQb : updateBuilder,
    ),
    insert: jest.fn(
      (
        entity: unknown,
        row: Record<string, unknown>,
      ): Promise<{ identifiers: Array<Record<string, unknown>> }> => {
        insertedRows.push({ entity, row });
        return Promise.resolve({ identifiers: [{ conversation_id: 'new-1' }] });
      },
    ),
    save: jest.fn(
      (
        entity: unknown,
        row: Record<string, unknown>,
      ): Promise<Record<string, unknown>> => {
        insertedRows.push({ entity, row });
        return Promise.resolve(row);
      },
    ),
  };
  const dataSource = {
    transaction: (cb: (m: unknown) => unknown) => Promise.resolve(cb(em)),
    // OPS-047 pre-check lookup (null = fresh key)
    getRepository: jest.fn(() => ({
      findOne: jest.fn().mockResolvedValue(null),
    })),
  };

  const categories = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        opts.category === undefined
          ? { id: 'cat-1', slug: 'billing', enabled: true }
          : (opts.category ?? null),
      ),
  };
  const members = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        opts.targetMembership === undefined
          ? { role_in_org: 'agent', status: 'active', ended_at: null }
          : (opts.targetMembership ?? null),
      ),
  };
  const users = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        opts.targetUser === undefined
          ? { user_id: 'agent-2', status: 'active' }
          : (opts.targetUser ?? null),
      ),
  };
  const organizations = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
  };

  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const config = { get: jest.fn().mockReturnValue(undefined) };

  const service = new SupportTicketMutationsService(
    dataSource as never,
    {} as never,
    categories as never,
    members as never,
    organizations as never,
    users as never,
    { authorizeTicket: authorize } as unknown as SupportTicketsService,
    audit as unknown as AuditService,
    config as unknown as ConfigService,
    { notify: jest.fn().mockResolvedValue(0) } as never,
    { notifyPeer: jest.fn(), notifyThreadCreated: jest.fn() } as never, // doctorPolicy (OPS-082)
    { loadForUser: jest.fn().mockResolvedValue([]) } as never, // permissions (OPS-082)
    { findOne: jest.fn().mockResolvedValue(null) } as never, // connections (OPS-082)
    { findOne: jest.fn().mockResolvedValue(null) } as never, // patients (OPS-082)
  );
  const actor = { user_id: 'agent-1', role: 'support' } as never;
  return {
    service,
    em,
    setCalls,
    insertedRows,
    authorize,
    audit,
    actor,
    users,
    members,
    categories,
  };
};

describe('SupportTicketMutationsService.setAssignee (OPS-043)', () => {
  const TARGET = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';

  it('rejects an unknown target user with SUPPORT_ASSIGNEE_INVALID (400)', async () => {
    const { service, actor, insertedRows } = setup({ targetUser: null });
    await expect(service.setAssignee(actor, 't-1', TARGET)).rejects.toThrow(
      BadRequestException,
    );
    expect(insertedRows).toEqual([]);
  });

  it('rejects a suspended target account', async () => {
    const { service, actor } = setup({
      targetUser: { user_id: TARGET, status: 'suspended' },
    });
    await expect(service.setAssignee(actor, 't-1', TARGET)).rejects.toThrow(
      /does not reference an active user/,
    );
  });

  it('rejects a user who is NOT a member of the ticket org (cross-org privilege block)', async () => {
    const { service, actor } = setup({ targetMembership: null });
    await expect(service.setAssignee(actor, 't-1', TARGET)).rejects.toThrow(
      /not an active support-team member/,
    );
  });

  it('rejects a member with an ineligible org role', async () => {
    const { service, actor } = setup({
      targetMembership: { role_in_org: 'owner' },
    });
    await expect(service.setAssignee(actor, 't-1', TARGET)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('assigns an eligible agent: atomic update + event + same-txn audit, NO status write', async () => {
    const { service, actor, setCalls, insertedRows, audit, em } = setup();
    const result = await service.setAssignee(actor, 't-1', TARGET);
    expect(result).toMatchObject({
      conversation_id: 't-1',
      assignee_id: TARGET,
    });

    expect(setCalls[0].assignee_id).toBe(TARGET);
    expect(setCalls[0]).not.toHaveProperty('status'); // status is structurally unreachable

    const eventRow = insertedRows.find((r) =>
      String((r.entity as { name?: string }).name ?? '').includes(
        'SupportTicketEvent',
      ),
    );
    expect(eventRow).toBeTruthy();
    expect(eventRow?.row).toMatchObject({
      action: 'ticket.assigned',
      actor_id: 'agent-1',
    });

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'support.ticket.assigned',
        entityId: 't-1',
        entityManager: em,
      }),
    );
  });

  it('unassign (null) needs no target validation', async () => {
    const { service, actor, users, setCalls } = setup();
    await service.setAssignee(actor, 't-1', null);
    expect(users.findOne).not.toHaveBeenCalled();
    expect(setCalls[0].assignee_id).toBeNull();
  });
});

describe('SupportTicketMutationsService.setCategory (OPS-043)', () => {
  it('rejects an unknown category with SUPPORT_CATEGORY_UNKNOWN', async () => {
    const { service, actor, insertedRows } = setup({ category: null });
    await expect(service.setCategory(actor, 't-1', 'cat-x')).rejects.toThrow(
      /Unknown support category/,
    );
    expect(insertedRows).toEqual([]);
  });

  it('rejects a disabled category with SUPPORT_CATEGORY_DISABLED', async () => {
    const { service, actor } = setup({
      category: { id: 'cat-1', slug: 'billing', enabled: false },
    });
    await expect(service.setCategory(actor, 't-1', 'cat-1')).rejects.toThrow(
      /disabled/,
    );
  });

  it('moves the ticket to an existing enabled category', async () => {
    const { service, actor, setCalls, audit } = setup();
    const result = await service.setCategory(actor, 't-1', 'cat-1');
    expect(result).toMatchObject({
      conversation_id: 't-1',
      category_id: 'cat-1',
    });
    expect(setCalls[0]).not.toHaveProperty('status');
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'support.ticket.category_changed' }),
    );
  });
});

describe('SupportTicketMutationsService.setPriority (OPS-043)', () => {
  it('updates priority through the authorize gate with no status write', async () => {
    const { service, actor, setCalls, authorize, audit } = setup();
    const result = await service.setPriority(actor, 't-1', 'HIGH');
    expect(result).toMatchObject({ conversation_id: 't-1', priority: 'HIGH' });
    expect(authorize).toHaveBeenCalledWith(actor, 't-1', 'priority');
    expect(setCalls[0].priority).toBe('HIGH');
    expect(setCalls[0]).not.toHaveProperty('status');
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'support.ticket.priority_changed' }),
    );
  });
});

describe('SupportTicketMutationsService.create — routing resolution (OPS-043)', () => {
  const CATEGORY_ID = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
  const buildWithRouting = (opts: {
    configured?: string;
    activeOrgs: Array<{ org_id: string }>;
  }) => {
    const insertedRows: InsertRow[] = [];
    // OPS-047: the in-transaction idempotency record (query-builder insert).
    const idemQb = {
      insert: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ identifiers: [] }),
    };
    const emLocal = {
      createQueryBuilder: (entity?: unknown) =>
        entity === ApiIdempotencyKey ? idemQb : undefined,
      insert: (
        entity: unknown,
        row: Record<string, unknown>,
      ): Promise<{ identifiers: Array<Record<string, unknown>> }> => {
        insertedRows.push({ entity, row });
        return Promise.resolve({ identifiers: [{ conversation_id: 'new-1' }] });
      },
      save: (
        entity: unknown,
        row: Record<string, unknown>,
      ): Promise<Record<string, unknown>> => {
        insertedRows.push({ entity, row });
        return Promise.resolve(row);
      },
    };
    const dataSource = {
      transaction: (cb: (m: unknown) => unknown) =>
        Promise.resolve(cb(emLocal)),
      // OPS-047 pre-check lookup (null = fresh key)
      getRepository: jest.fn(() => ({
        findOne: jest.fn().mockResolvedValue(null),
      })),
    };
    const config = { get: jest.fn(() => opts.configured) };
    const organizations = {
      findOne: jest.fn().mockResolvedValue(
        opts.configured
          ? {
              org_id: opts.configured,
              kind: 'support_team',
              status: 'active',
            }
          : null,
      ),
      find: jest.fn().mockResolvedValue(opts.activeOrgs),
    };
    const service = new SupportTicketMutationsService(
      dataSource as never,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ conversation_id: 'new-1', subject: 's' }),
      } as never,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ id: CATEGORY_ID, enabled: true }),
      } as never,
      { findOne: jest.fn().mockResolvedValue(null) } as never,
      organizations as never,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ user_id: 'c-1', status: 'active' }),
      } as never,
      { authorizeTicket: jest.fn() } as unknown as SupportTicketsService,
      { log: jest.fn() } as unknown as AuditService,
      config as unknown as ConfigService,
      { notify: jest.fn().mockResolvedValue(0) } as never,
      { notifyPeer: jest.fn(), notifyThreadCreated: jest.fn() } as never, // doctorPolicy (OPS-082)
      { loadForUser: jest.fn().mockResolvedValue([]) } as never, // permissions (OPS-082)
      { findOne: jest.fn().mockResolvedValue(null) } as never, // connections (OPS-082)
      { findOne: jest.fn().mockResolvedValue(null) } as never, // patients (OPS-082)
    );
    return { service, organizations, insertedRows };
  };
  const actor = { user_id: 'c-1', role: 'patient' } as never;
  const dto = { subject: 's', category_id: CATEGORY_ID };

  it('uses SUPPORT_ORG_ID when it references an active support org', async () => {
    const { service, organizations } = buildWithRouting({
      configured: 'org-A',
      activeOrgs: [{ org_id: 'org-A' }],
    });
    await service.create(actor, dto, 'idem-key');
    expect(organizations.findOne).toHaveBeenCalledWith({
      where: { org_id: 'org-A' },
    });
  });

  it('fails CLOSED (503) with zero active support orgs and no configuration', async () => {
    const { service } = buildWithRouting({ activeOrgs: [] });
    await expect(service.create(actor, dto, 'idem-key')).rejects.toThrow(
      /SUPPORT_ORG_ID/,
    );
  });

  it('fails CLOSED (503) when multiple support orgs are active and nothing disambiguates', async () => {
    const { service } = buildWithRouting({
      activeOrgs: [{ org_id: 'org-A' }, { org_id: 'org-B' }],
    });
    await expect(service.create(actor, dto, 'idem-key')).rejects.toThrow(
      /routing needs/,
    );
  });

  it('one active support org resolves without configuration', async () => {
    const { service, insertedRows } = buildWithRouting({
      activeOrgs: [{ org_id: 'org-A' }],
    });
    await service.create(actor, dto, 'idem-key');
    const convRow = insertedRows.find((r) =>
      String((r.entity as { name?: string }).name ?? '').includes(
        'ChatConversation',
      ),
    );
    expect(convRow?.row).toMatchObject({
      organization_id: 'org-A',
      opened_by: 'c-1',
      status: 'NEW',
      escalated: false,
    });
  });
});
