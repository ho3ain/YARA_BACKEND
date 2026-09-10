import { SupportAccessPolicyService } from './support-access-policy.service';
import { PermissionsService } from '../../auth/services/permissions.service';
import type { ChatConversation } from '../../../entities/communication/chat-conversation.entity';

/**
 * OPS-043 unit gate — allowed_actions is a backend CALCULATION that must
 * mirror decide() exactly: customer-first scope, suspended accounts fail
 * closed, active org membership, live permission, supervisor-only
 * escalate/reopen, the reopen window, CLOSED-blocks-reply. The full-stack
 * truth is proven by scripts/ops-043-e2e.mjs.
 */

const day = 86_400_000;

const ticket = (over: Partial<ChatConversation> = {}) =>
  ({
    conversation_id: 't-1',
    organization_id: 'org-A',
    opened_by: 'customer-1',
    status: 'OPEN',
    escalated: false,
    resolved_at: null,
    closed_at: null,
    updated_at: new Date(),
    created_at: new Date(),
    ...over,
  }) as ChatConversation;

const mkPolicy = (
  opts: {
    membership?: { role_in_org: string; organization_id: string } | null;
    accountStatus?: string;
    participant?: {
      conversation_id: string;
      user_id: string;
      role: string;
    } | null;
  } = { membership: { role_in_org: 'agent', organization_id: 'org-A' } },
) => {
  const members: Record<string, jest.Mock> = {
    findOne: jest.fn(
      ({ where }: { where: { organization_id?: string } }): unknown =>
        opts.membership &&
        where.organization_id === opts.membership.organization_id
          ? { ...opts.membership, status: 'active', ended_at: null }
          : null,
    ),
    createQueryBuilder: jest.fn(() => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of ['innerJoin', 'where', 'andWhere', 'select'])
        qb[m] = jest.fn().mockReturnThis();
      qb.getRawMany = jest.fn().mockResolvedValue([]);
      return qb;
    }),
  };
  const participants = {
    findOne: jest.fn(({ where }: { where: { conversation_id?: string } }) =>
      Promise.resolve(
        opts.participant &&
          where.conversation_id === opts.participant.conversation_id
          ? opts.participant
          : null,
      ),
    ),
  };
  const users = {
    findOne: jest.fn().mockResolvedValue({
      user_id: 'u',
      status: opts.accountStatus ?? 'active',
    }),
  };
  const organizations = {};
  const permissionsService = { loadForUser: jest.fn().mockResolvedValue([]) };
  const policy = new SupportAccessPolicyService(
    members as never,
    organizations as never,
    participants as never,
    users as never,
    permissionsService as unknown as PermissionsService,
  );
  return { policy, members, participants, users, permissionsService };
};

const AGENT_PERMS = [
  'support.ticket.read',
  'support.ticket.reply',
  'support.ticket.assign',
  'support.ticket.status',
  'support.ticket.priority',
  'support.ticket.category',
  'support.ticket.note_internal',
];
const SUPERVISOR_PERMS = [...AGENT_PERMS, 'support.ticket.escalate'];

describe('SupportAccessPolicy.allowedActions (OPS-043)', () => {
  const actor = (permissions: string[], user_id = 'agent-1') => ({
    user_id,
    permissions,
  });

  it('customer (opened_by) sees reply only — and nothing on a CLOSED ticket', async () => {
    const { policy } = mkPolicy();
    const open = await policy.allowedActions(
      actor(AGENT_PERMS, 'customer-1'),
      ticket(),
    );
    expect(open).toEqual(['reply']);

    const closed = await policy.allowedActions(
      actor(AGENT_PERMS, 'customer-1'),
      ticket({ status: 'CLOSED' }),
    );
    expect(closed).toEqual([]);
  });

  it('explicit CUSTOMER participant is customer scope (never staff actions)', async () => {
    const { policy } = mkPolicy({
      participant: {
        conversation_id: 't-1',
        user_id: 'customer-9',
        role: 'CUSTOMER',
      },
    });
    const actions = await policy.allowedActions(
      actor(AGENT_PERMS, 'customer-9'),
      ticket({ opened_by: 'someone-else' }),
    );
    expect(actions).toEqual(['reply']);
  });

  it('suspended account fails closed (empty list)', async () => {
    const { policy } = mkPolicy({ accountStatus: 'suspended' });
    const actions = await policy.allowedActions(actor(AGENT_PERMS), ticket());
    expect(actions).toEqual([]);
  });

  it('member of another organization fails closed (empty list)', async () => {
    const { policy } = mkPolicy({
      membership: { role_in_org: 'agent', organization_id: 'org-B' },
    });
    const actions = await policy.allowedActions(actor(AGENT_PERMS), ticket());
    expect(actions).toEqual([]);
  });

  it('agent gets every permission-backed action but NEVER escalate/reopen', async () => {
    const { policy } = mkPolicy({
      membership: { role_in_org: 'agent', organization_id: 'org-A' },
    });
    const actions = await policy.allowedActions(actor(AGENT_PERMS), ticket());
    expect(actions.sort()).toEqual(
      [
        'reply',
        'assign',
        'change_status',
        'change_priority',
        'change_category',
        'add_internal_note',
      ].sort(),
    );
  });

  it('missing individual permission → that action is absent (live grant set honored)', async () => {
    const { policy } = mkPolicy({
      membership: { role_in_org: 'agent', organization_id: 'org-A' },
    });
    const actions = await policy.allowedActions(
      actor(AGENT_PERMS.filter((p) => p !== 'support.ticket.note_internal')),
      ticket(),
    );
    expect(actions).not.toContain('add_internal_note');
    expect(actions).toContain('reply');
  });

  it('supervisor on RESOLVED within window gets escalate + reopen', async () => {
    const { policy } = mkPolicy({
      membership: { role_in_org: 'supervisor', organization_id: 'org-A' },
    });
    const actions = await policy.allowedActions(
      actor(SUPERVISOR_PERMS),
      ticket({
        status: 'RESOLVED',
        resolved_at: new Date(Date.now() - 2 * day),
      }),
    );
    expect(actions).toContain('escalate');
    expect(actions).toContain('reopen');
  });

  it('supervisor on RESOLVED beyond the 7-day window gets escalate but NOT reopen', async () => {
    const { policy } = mkPolicy({
      membership: { role_in_org: 'supervisor', organization_id: 'org-A' },
    });
    const actions = await policy.allowedActions(
      actor(SUPERVISOR_PERMS),
      ticket({
        status: 'RESOLVED',
        resolved_at: new Date(Date.now() - 8 * day),
        updated_at: new Date(Date.now() - 8 * day),
      }),
    );
    expect(actions).toContain('escalate');
    expect(actions).not.toContain('reopen');
  });

  it('OPEN ticket never offers reopen (reopen sources are RESOLVED/CLOSED only)', async () => {
    const { policy } = mkPolicy({
      membership: { role_in_org: 'supervisor', organization_id: 'org-A' },
    });
    const actions = await policy.allowedActions(
      actor(SUPERVISOR_PERMS),
      ticket({ status: 'OPEN' }),
    );
    expect(actions).toContain('escalate');
    expect(actions).not.toContain('reopen');
  });

  it('CLOSED ticket hides reply + change_status, keeps reopen within window', async () => {
    const { policy } = mkPolicy({
      membership: { role_in_org: 'supervisor', organization_id: 'org-A' },
    });
    const actions = await policy.allowedActions(
      actor(SUPERVISOR_PERMS),
      ticket({ status: 'CLOSED', closed_at: new Date() }),
    );
    expect(actions).not.toContain('reply');
    expect(actions).not.toContain('change_status');
    expect(actions).toContain('reopen');
  });
});
