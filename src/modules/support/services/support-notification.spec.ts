import { SupportNotificationService } from './support-notification.service';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import type { ChatConversation } from '../../../entities/communication/chat-conversation.entity';

/** Typed accessor for the creator.create call at `index` (mock.calls is any[]). */
const createDtoAt = (
  creator: { create: jest.Mock },
  index: number,
): {
  user_id: string;
  idempotency_key: string;
  type: string;
  metadata: unknown;
} =>
  (
    creator.create.mock.calls as Array<
      [
        {
          user_id: string;
          idempotency_key: string;
          type: string;
          metadata: unknown;
        },
      ]
    >
  )[index][0];

/**
 * OPS-044 unit gate — the recipient matrix derives ONLY from the existing
 * org/membership model: same-org staff for team events, exactly the assigned
 * agent for assignment, eligible supervisors for escalation, the actual
 * customer for resolution. Suspended/inactive recipients and the causing
 * actor are excluded. Dedupe keys are stable per logical event.
 */

const ticket = (over: Partial<ChatConversation> = {}) =>
  ({
    conversation_id: 't-1',
    organization_id: 'org-A',
    opened_by: 'customer-1',
    assignee_id: null,
    subject: 'تیکت تست',
    status: 'OPEN',
    ...over,
  }) as ChatConversation;

interface Opts {
  teamMembers?: string[];
  supervisors?: string[];
  accountStatus?: (userId: string) => string;
  templateFound?: boolean;
  createdRows?: number;
}

const setup = (opts: Opts = {}) => {
  const team = opts.teamMembers ?? ['agent-1', 'agent-2'];
  const sups = opts.supervisors ?? ['sup-1'];
  const statusOf = opts.accountStatus ?? (() => 'active');

  const rolesSeen: string[][] = [];
  const members = {
    createQueryBuilder: () => {
      const qb: Record<string, jest.Mock> = {
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn((_sql: string, params?: { roles?: string[] }) => {
          if (params?.roles) rolesSeen.push(params.roles);
          return qb;
        }),
        select: jest.fn().mockReturnThis(),
        getRawMany: jest.fn(() => {
          // The LAST role-cohort query decides which pool is requested.
          // SUPERVISOR_ROLES = ['supervisor','admin'] EXACTLY (the staff
          // vocabulary also contains supervisors — length is the selector).
          const roles = rolesSeen[rolesSeen.length - 1] ?? [];
          const pool =
            roles.length === 2 && roles.includes('supervisor') ? sups : team;
          return Promise.resolve(
            pool
              .filter((u) => statusOf(u) === 'active')
              .map((user_id) => ({ user_id })),
          );
        }),
      };
      return qb;
    },
  };
  const users = {
    findOne: jest.fn(({ where }: { where: { user_id: string } }) =>
      Promise.resolve({
        user_id: where.user_id,
        status: statusOf(where.user_id),
      }),
    ),
  };
  const templates = {
    findOne: jest.fn().mockResolvedValue(
      opts.templateFound === false
        ? null
        : {
            template_id: 'tpl-1',
            name: 'support.ticket.created',
            subject: 'تیکت',
            body_template: 'بدنه {{subject}}',
            channels: ['in_app'],
          },
    ),
  };
  const creator = {
    create: jest.fn().mockResolvedValue(
      opts.createdRows === undefined
        ? [{ notification_id: 'n-1' }]
        : Array.from({ length: opts.createdRows }, () => ({
            notification_id: 'n',
          })),
    ),
  };
  const service = new SupportNotificationService(
    members as never,
    users as never,
    templates as never,
    creator as unknown as NotificationCreatorService,
  );
  return { service, members, users, templates, creator };
};

describe('SupportNotificationService recipient matrix (OPS-044)', () => {
  it('ticket.created → the org support team, excluding the causing actor', async () => {
    const { service, creator } = setup({ teamMembers: ['agent-1', 'agent-2'] });
    const n = await service.notify('ticket.created', ticket(), {
      user_id: 'agent-2',
    });
    expect(n).toBe(1); // agent-2 is the actor → only agent-1 notified
    expect(creator.create).toHaveBeenCalledTimes(1);
    expect(createDtoAt(creator, 0).user_id).toBe('agent-1');
  });

  it('ticket.assigned → EXACTLY the assigned agent (never other agents)', async () => {
    const { service, creator } = setup({
      teamMembers: ['agent-1', 'agent-2'],
    });
    const n = await service.notify(
      'ticket.assigned',
      ticket({ assignee_id: 'agent-2' }),
      { user_id: 'sup-1' },
    );
    expect(n).toBe(1);
    expect(createDtoAt(creator, 0).user_id).toBe('agent-2');
    const recipients = (
      creator.create.mock.calls as Array<[{ user_id: string }]>
    ).map((c) => c[0].user_id);
    expect(recipients).not.toContain('agent-1');
  });

  it('ticket.assigned with suspended assignee → nobody (fail closed)', async () => {
    const { service, creator } = setup({
      accountStatus: (u) => (u === 'agent-2' ? 'suspended' : 'active'),
    });
    const n = await service.notify(
      'ticket.assigned',
      ticket({ assignee_id: 'agent-2' }),
    );
    expect(n).toBe(0);
    expect(creator.create).not.toHaveBeenCalled();
  });

  it('customer_reply → current assignee only; UNASSIGNED ticket notifies nobody', async () => {
    const withAssignee = setup({ teamMembers: ['agent-1', 'agent-9'] });
    await withAssignee.service.notify(
      'customer_reply',
      ticket({ assignee_id: 'agent-9' }),
    );
    expect(createDtoAt(withAssignee.creator, 0).user_id).toBe('agent-9');

    const unassigned = setup({ teamMembers: ['agent-1', 'agent-2'] });
    const n = await unassigned.service.notify(
      'customer_reply',
      ticket({ assignee_id: null }),
    );
    expect(n).toBe(0);
    expect(unassigned.creator.create).not.toHaveBeenCalled();
  });

  it('ticket.escalated → eligible supervisors only (agents never notified)', async () => {
    const { service, creator } = setup({
      teamMembers: ['agent-1', 'agent-2'],
      supervisors: ['sup-1'],
    });
    await service.notify('ticket.escalated', ticket());
    const recipients = (
      creator.create.mock.calls as Array<[{ user_id: string }]>
    ).map((c) => c[0].user_id);
    expect(recipients).toEqual(['sup-1']);
  });

  it('ticket.resolved → the actual ticket customer', async () => {
    const { service, creator } = setup();
    await service.notify(
      'ticket.resolved',
      ticket({ opened_by: 'customer-1' }),
    );
    expect(createDtoAt(creator, 0).user_id).toBe('customer-1');
  });

  it('dedupe key is stable per (event, ticket, recipient) and typed SUPPORT with ticket metadata only', async () => {
    const { service, creator } = setup();
    await service.notify('ticket.created', ticket(), { user_id: 'someone' });
    const dto = createDtoAt(creator, 0);
    expect(dto.idempotency_key).toBe(
      service.dedupeKeyFor('ticket.created', 't-1', 'agent-1'),
    );
    expect(dto.type).toBe('SUPPORT');
    expect(dto.metadata).toEqual({ ticket_id: 't-1', event: 'ticket.created' });
    expect(JSON.stringify(dto)).not.toMatch(/دارو|medication|پزشک|diagnos/i);
  });

  it('creator dedupe (already-created) counts ZERO rows, never duplicates', async () => {
    const { service } = setup({ createdRows: 0 });
    const n = await service.notify('ticket.created', ticket());
    expect(n).toBe(0);
  });

  it('a missing template is reported honestly (0 created, no fake success)', async () => {
    const { service, creator } = setup({ templateFound: false });
    const n = await service.notify('ticket.created', ticket());
    expect(n).toBe(0);
    expect(creator.create).not.toHaveBeenCalled();
  });

  it('notification failure NEVER breaks the caller (best-effort)', async () => {
    const { service, creator } = setup();
    creator.create.mockRejectedValueOnce(new Error('queue down'));
    const n = await service.notify('ticket.created', ticket());
    expect(n).toBe(0);
  });
});
