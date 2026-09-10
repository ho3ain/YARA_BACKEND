import { SupportAccessPolicyService } from './support-access-policy.service';
import { PermissionsService } from '../../auth/services/permissions.service';
import type { ChatConversation } from '../../../entities/communication/chat-conversation.entity';

const ticket = (over: Partial<ChatConversation> = {}) =>
  ({
    conversation_id: 't-1',
    organization_id: 'org-A',
    opened_by: 'customer-1',
    status: 'OPEN',
    ...over,
  }) as ChatConversation;

const mkPolicy = (
  opts: {
    membership?: { role_in_org: string; organization_id: string } | null;
    staffEverywhere?: boolean;
    accountStatus?: string;
    participant?: {
      conversation_id: string;
      user_id: string;
      role: string;
    } | null;
  } = {
    membership: { role_in_org: 'agent', organization_id: 'org-A' },
  },
) => {
  const mkParticipants = opts.participant ?? null;
  const members: Record<string, jest.Mock> = {
    findOne: jest.fn(
      ({
        where,
      }: {
        where: { organization_id?: string };
      }): null | {
        role_in_org: string;
        organization_id: string;
        status: string;
        ended_at: null;
      } =>
        opts.membership &&
        where.organization_id === opts.membership.organization_id
          ? { ...opts.membership, status: 'active', ended_at: null }
          : null,
    ),
    createQueryBuilder: jest.fn(() => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of ['innerJoin', 'where', 'andWhere'])
        qb[m] = jest.fn().mockReturnThis();
      qb.getOne = jest
        .fn()
        .mockResolvedValue(
          opts.staffEverywhere === false
            ? null
            : opts.membership
              ? { member_id: 'm-1' }
              : null,
        );
      return qb;
    }),
  };
  const participants = {
    findOne: jest.fn(({ where }: { where: { conversation_id?: string } }) =>
      Promise.resolve(
        mkParticipants &&
          where.conversation_id === mkParticipants.conversation_id
          ? mkParticipants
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

describe('SupportAccessPolicy (OPS-041 — centralized, fail-closed)', () => {
  const actor = (permissions: string[], user_id = 'agent-1') => ({
    user_id,
    permissions,
  });

  it('agent of the ticket org with support.ticket.read may read an unassigned ticket', async () => {
    const { policy } = mkPolicy();
    const d = await policy.decide(
      actor(['support.ticket.read']),
      ticket(),
      'read',
    );
    expect(d.allowed).toBe(true);
    expect(d.customerScope).toBe(false);
    expect(d.staff).toBe(true);
  });

  it('cross-org agent → SUPPORT_CROSS_ORG (staff, 403 semantics)', async () => {
    const { policy } = mkPolicy({
      membership: { role_in_org: 'agent', organization_id: 'org-A' },
    });
    const d = await policy.decide(
      actor(['support.ticket.read']),
      ticket({ organization_id: 'org-B' }),
      'read',
    );
    expect(d).toMatchObject({
      allowed: false,
      reason: 'SUPPORT_CROSS_ORG',
      staff: true,
    });
  });

  it('non-staff actor → SUPPORT_CROSS_ORG with staff=false (maps to 404 — no existence leak)', async () => {
    const { policy } = mkPolicy({ membership: null, staffEverywhere: false });
    const d = await policy.decide(
      actor(['support.ticket.read']),
      ticket(),
      'read',
    );
    expect(d).toMatchObject({
      allowed: false,
      reason: 'SUPPORT_CROSS_ORG',
      staff: false,
    });
  });

  it('permission removed → immediate SUPPORT_PERMISSION_DENIED even for a member', async () => {
    const { policy } = mkPolicy();
    const d = await policy.decide(actor([]), ticket(), 'read');
    expect(d).toMatchObject({
      allowed: false,
      reason: 'SUPPORT_PERMISSION_DENIED',
    });
  });

  it('suspended account fails closed (no path grants access)', async () => {
    const { policy } = mkPolicy({ accountStatus: 'suspended' });
    const d = await policy.decide(
      actor([
        'support.ticket.read',
        'support.ticket.status',
        'support.ticket.escalate',
      ]),
      ticket(),
      'escalate',
    );
    expect(d).toMatchObject({
      allowed: false,
      reason: 'SUPPORT_PERMISSION_DENIED',
    });
  });

  it('the ticket customer may read and reply but NOTHING else', async () => {
    const { policy } = mkPolicy({ membership: null, staffEverywhere: false });
    const read = await policy.decide(actor([], 'customer-1'), ticket(), 'read');
    expect(read).toMatchObject({ allowed: true, customerScope: true });

    const reply = await policy.decide(
      actor([], 'customer-1'),
      ticket(),
      'reply',
    );
    expect(reply.allowed).toBe(true);

    const status = await policy.decide(
      actor([], 'customer-1'),
      ticket(),
      'status',
    );
    expect(status).toMatchObject({
      allowed: false,
      reason: 'SUPPORT_FORBIDDEN',
    });

    const note = await policy.decide(
      actor([], 'customer-1'),
      ticket(),
      'note_internal',
    );
    expect(note).toMatchObject({ allowed: false, reason: 'SUPPORT_FORBIDDEN' });
  });

  it('a CUSTOMER participant (not opened_by) has customer scope on that ticket only', async () => {
    const base = mkPolicy({
      membership: null,
      staffEverywhere: false,
      participant: {
        conversation_id: 't-1',
        user_id: 'customer-2',
        role: 'CUSTOMER',
      },
    });
    const d = await base.policy.decide(
      actor([], 'customer-2'),
      ticket(),
      'read',
    );
    expect(d).toMatchObject({ allowed: true, customerScope: true });
    // a different ticket's participant row must not leak scope
    const other = mkPolicy({
      membership: null,
      staffEverywhere: false,
      participant: {
        conversation_id: 't-9',
        user_id: 'customer-2',
        role: 'CUSTOMER',
      },
    });
    const d2 = await other.policy.decide(
      actor([], 'customer-2'),
      ticket(),
      'read',
    );
    expect(d2.allowed).toBe(false);
  });

  it('supervisor operations: agent denied, supervisor allowed (with permission)', async () => {
    const agent = mkPolicy({
      membership: { role_in_org: 'agent', organization_id: 'org-A' },
    });
    const dAgent = await agent.policy.decide(
      actor(['support.ticket.escalate']),
      ticket(),
      'escalate',
    );
    expect(dAgent).toMatchObject({
      allowed: false,
      reason: 'SUPPORT_FORBIDDEN',
    });

    const supervisor = mkPolicy({
      membership: { role_in_org: 'supervisor', organization_id: 'org-A' },
    });
    const dSup = await supervisor.policy.decide(
      actor(['support.ticket.escalate']),
      ticket(),
      'escalate',
    );
    expect(dSup.allowed).toBe(true);
  });

  it('customer cannot reply to a CLOSED ticket (SUPPORT_TICKET_CLOSED)', async () => {
    const { policy } = mkPolicy({ membership: null, staffEverywhere: false });
    const d = await policy.decide(
      actor([], 'customer-1'),
      ticket({ status: 'CLOSED' }),
      'reply',
    );
    expect(d).toMatchObject({
      allowed: false,
      reason: 'SUPPORT_TICKET_CLOSED',
    });
  });
});
