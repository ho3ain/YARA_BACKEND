import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { createHash } from 'crypto';

import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { ChatMessage } from '../../../entities/communication/chat-message.entity';
import { ConversationParticipant } from '../../../entities/communication/conversation-participant.entity';
import {
  SUPPORT_IDEMPOTENCY_KEY_CONFLICT,
  SUPPORT_IDEMPOTENCY_KEY_REQUIRED,
  SUPPORT_MESSAGE_TOO_LONG,
  SUPPORT_MESSAGE_VISIBILITY_INVALID,
  SupportTicketMessagesService,
} from './support-ticket-messages.service';
import { SupportTicketsService } from './support-tickets.service';
import { SupportAccessPolicyService } from './support-access-policy.service';
import { AuditService } from '../../audit/services/audit.service';
import { SupportNotificationService } from './support-notification.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * OPS-046 unit gate — the 24 mandated behaviors of the message write
 * surface: SYSTEM rejection, server-derived authorship, locked
 * `support.ticket.note_internal` gate, row-locked monotonic seq, dedupe
 * exactly-once, creator-only edit/soft-delete, per-actor read marker, and
 * metadata-only audits (NEVER the message text). Full-stack concurrency +
 * visibility proofs: scripts/ops-046-e2e.mjs.
 */

const actor = (over: Partial<AuthenticatedUser> = {}) =>
  ({
    user_id: 'agent-1',
    permissions: ['support.ticket.reply', 'support.ticket.note_internal'],
    ...over,
  }) as AuthenticatedUser;

const ticket = (over: Partial<ChatConversation> = {}) =>
  ({
    conversation_id: 't-1',
    organization_id: 'org-A',
    opened_by: 'customer-1',
    status: 'OPEN',
    escalated: false,
    ...over,
  }) as ChatConversation;

const message = (over: Partial<ChatMessage> = {}) =>
  ({
    message_id: 'm-1',
    conversation_id: 't-1',
    sender_id: 'agent-1',
    content: 'hello',
    visibility: 'CUSTOMER',
    author_role: 'AGENT',
    conversation_seq: 2,
    sent_at: new Date(),
    edited_at: null,
    deleted_at: null,
    ...over,
  }) as ChatMessage;

interface Opts {
  /** customerScope from authorizeTicket — drives author_role. */
  customerScope?: boolean;
  noteAllowed?: boolean;
  closed?: boolean;
  /** existing row found by the dedupe fast path */
  existing?: ChatMessage | null;
  /** throw 23505 on insert (concurrent retry race) */
  uniqueRace?: boolean;
  authorizeError?: Error;
  /** the persisted row the outer repository returns (post-mutation state) */
  messageRow?: ChatMessage;
}

const uniqueViolation = (constraint: string) =>
  new QueryFailedError('INSERT', [], {
    code: '23505',
    constraint,
    detail: 'Key already exists',
  } as unknown as Error);

/** Typed finder over audit.log.mock.calls (mock.calls is any[]). */
const auditCall = (
  audit: { log: jest.Mock },
  action: string,
): { action: string; payload: Record<string, unknown> } | undefined =>
  (
    audit.log.mock.calls as Array<
      [{ action: string; payload: Record<string, unknown> }]
    >
  ).find((c) => c[0].action === action)?.[0];

const setup = (opts: Opts = {}) => {
  const decision = {
    allowed: true,
    customerScope: opts.customerScope ?? false,
    staff: !(opts.customerScope ?? false),
  };
  const authorize = jest.fn().mockImplementation(() => {
    if (opts.authorizeError) return Promise.reject(opts.authorizeError);
    return Promise.resolve({
      ticket: ticket({ status: opts.closed ? 'CLOSED' : 'OPEN' }),
      decision,
    });
  });
  const decide = jest.fn().mockResolvedValue({
    allowed: opts.noteAllowed ?? true,
    customerScope: false,
    staff: true,
  });
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const notify = jest.fn().mockResolvedValue(1);

  const insertedIds: string[] = [];
  const messageEmRepo = {
    findOne: jest.fn().mockResolvedValue(opts.existing ?? null),
    createQueryBuilder: () => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of ['select', 'where', 'setLock'])
        qb[m] = jest.fn().mockReturnThis();
      qb.getRawOne = jest
        .fn()
        .mockResolvedValue({ max_seq: opts.closed ? '7' : '1' });
      return qb;
    },
    insert: jest.fn().mockImplementation((values: Partial<ChatMessage>) => {
      if (opts.uniqueRace) {
        return Promise.reject(uniqueViolation('UQ_support_message_dedupe'));
      }
      insertedIds.push(values.message_id as string);
      return Promise.resolve({ identifiers: [{ message_id: 'm-new' }] });
    }),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const conversationEmRepo = {
    createQueryBuilder: jest.fn(() => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of ['where', 'setLock']) qb[m] = jest.fn().mockReturnThis();
      qb.getOne = jest.fn().mockResolvedValue(ticket());
      return qb;
    }),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const participantEmRepo = {
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    insert: jest.fn().mockResolvedValue({ identifiers: [] }),
  };
  const em = {
    getRepository: jest.fn().mockImplementation((entity: unknown) => {
      if (entity === ChatConversation) return conversationEmRepo;
      if (entity === ConversationParticipant) return participantEmRepo;
      return messageEmRepo;
    }),
  };
  const dataSource = {
    transaction: jest.fn((cb: (em2: unknown) => unknown) =>
      Promise.resolve(cb(em)),
    ),
  };
  // Honors the creator-only WHERE (sender_id) the way the real DB does —
  // a mock that returned any row regardless would make creator-only
  // enforcement untestable. A dedupe replay returns the EXISTING row, so
  // the post-write read resolves to it as well.
  const currentRow = opts.messageRow ?? opts.existing ?? message();
  const messages = {
    findOne: jest
      .fn()
      .mockImplementation((findOpts?: { where?: { sender_id?: string } }) => {
        const sender = findOpts?.where?.sender_id;
        if (sender && sender !== currentRow.sender_id) {
          return Promise.resolve(null);
        }
        return Promise.resolve(currentRow);
      }),
  };
  const participants = {
    findOne: jest.fn().mockResolvedValue(null),
  };

  const service = new SupportTicketMessagesService(
    dataSource as unknown as never,
    messages as unknown as never,
    participants as unknown as never,
    { authorizeTicket: authorize } as unknown as SupportTicketsService,
    { decide } as unknown as SupportAccessPolicyService,
    audit as unknown as AuditService,
    { notify } as unknown as SupportNotificationService,
    { notifyPeer: jest.fn() } as never, // doctorPolicy (OPS-082)
  );

  return {
    service,
    authorize,
    decide,
    audit,
    notify,
    messages,
    messageEmRepo,
    conversationEmRepo,
    participantEmRepo,
    insertedIds,
  };
};

describe('SupportTicketMessagesService — create (OPS-046)', () => {
  it('1. rejects a missing Idempotency-Key (400 SUPPORT_IDEMPOTENCY_KEY_REQUIRED)', async () => {
    const { service } = setup();
    await expect(
      service.create(actor(), 't-1', { content: 'hi' }, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(actor(), 't-1', { content: 'hi' }, undefined),
    ).rejects.toMatchObject({
      response: { error_code: SUPPORT_IDEMPOTENCY_KEY_REQUIRED },
    });
  });

  it('2. rejects visibility SYSTEM — server-only, never client-selectable (400)', async () => {
    const { service, messageEmRepo } = setup();
    await expect(
      service.create(
        actor(),
        't-1',
        { content: 'hi', visibility: 'SYSTEM' as never },
        'key-1',
      ),
    ).rejects.toMatchObject({
      response: { error_code: SUPPORT_MESSAGE_VISIBILITY_INVALID },
    });
    expect(messageEmRepo.insert).not.toHaveBeenCalled();
  });

  it('3. rejects whitespace-only content (400)', async () => {
    const { service, messageEmRepo } = setup();
    await expect(
      service.create(actor(), 't-1', { content: '   ' }, 'key-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(messageEmRepo.insert).not.toHaveBeenCalled();
  });

  it('4. rejects content above the 5000 bound (400 SUPPORT_MESSAGE_TOO_LONG)', async () => {
    const { service, messageEmRepo } = setup();
    await expect(
      service.create(actor(), 't-1', { content: 'x'.repeat(5001) }, 'key-1'),
    ).rejects.toMatchObject({
      response: { error_code: SUPPORT_MESSAGE_TOO_LONG },
    });
    expect(messageEmRepo.insert).not.toHaveBeenCalled();
  });

  it('5. customer post → author_role CUSTOMER (server-derived), default visibility CUSTOMER, trimmed content, seq = MAX+1 under the row lock', async () => {
    const { service, messageEmRepo, conversationEmRepo } = setup({
      customerScope: true,
      messageRow: message({
        author_role: 'CUSTOMER',
        visibility: 'CUSTOMER',
        content: 'hello world',
        sender_id: 'customer-1',
      }),
    });
    const row = await service.create(
      actor({ user_id: 'customer-1', permissions: ['support.ticket.reply'] }),
      't-1',
      { content: '  hello world  ' },
      'key-1',
    );
    expect(row.author_role).toBe('CUSTOMER');
    expect(row.visibility).toBe('CUSTOMER');
    expect(row.content).toBe('hello world');
    expect(conversationEmRepo.createQueryBuilder).toHaveBeenCalled();
    expect(messageEmRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        author_role: 'CUSTOMER',
        visibility: 'CUSTOMER',
        conversation_seq: 2,
      }),
    );
  });

  it('6. staff CUSTOMER-visibility post → author_role AGENT', async () => {
    const { service, messageEmRepo } = setup();
    await service.create(actor(), 't-1', { content: 'hi' }, 'key-1');
    expect(messageEmRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({ author_role: 'AGENT', visibility: 'CUSTOMER' }),
    );
  });

  it('7. staff INTERNAL without support.ticket.note_internal → 403 + deny-audited, no row', async () => {
    const { service, messageEmRepo, audit } = setup({ noteAllowed: false });
    await expect(
      service.create(
        actor(),
        't-1',
        { content: 'hi', visibility: 'INTERNAL' },
        'key-1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(messageEmRepo.insert).not.toHaveBeenCalled();
    const deny = auditCall(audit, 'support.access_denied');
    expect(deny?.payload).toEqual({
      operation: 'note_internal',
      reason: 'SUPPORT_FORBIDDEN',
    });
  });

  it('8. staff INTERNAL with the locked permission → INTERNAL/AGENT row; no customer_reply notification for staff posts', async () => {
    const { service, messageEmRepo, notify } = setup({
      messageRow: message({ visibility: 'INTERNAL', author_role: 'AGENT' }),
    });
    const row = await service.create(
      actor(),
      't-1',
      { content: 'note', visibility: 'INTERNAL' },
      'key-1',
    );
    expect(row.visibility).toBe('INTERNAL');
    expect(row.author_role).toBe('AGENT');
    expect(notify).not.toHaveBeenCalled();
    expect(messageEmRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({ author_role: 'AGENT', visibility: 'INTERNAL' }),
    );
  });

  it('9. CLOSED ticket rejects replies with SUPPORT_TICKET_CLOSED (staff included)', async () => {
    const { service, messageEmRepo } = setup({
      closed: true,
      authorizeError: new ForbiddenException({
        error_code: 'SUPPORT_TICKET_CLOSED',
      }),
    });
    await expect(
      service.create(actor(), 't-1', { content: 'hi' }, 'key-1'),
    ).rejects.toMatchObject({
      response: { error_code: 'SUPPORT_TICKET_CLOSED' },
    });
    expect(messageEmRepo.insert).not.toHaveBeenCalled();
  });

  it('10. retried Idempotency-Key hits the dedupe fast path → SAME row, no second insert', async () => {
    const { service, messageEmRepo } = setup({
      // identical replay: same author + same content
      existing: message({ message_id: 'm-original', content: 'hi' }),
    });
    const row = await service.create(
      actor(),
      't-1',
      { content: 'hi' },
      'key-1',
    );
    expect(row.message_id).toBe('m-original');
    expect(messageEmRepo.insert).not.toHaveBeenCalled();
  });

  it('11. concurrent retry losing the unique race (23505 UQ_support_message_dedupe) resolves to the winner row — exactly one row', async () => {
    const { service, messages, messageEmRepo } = setup({ uniqueRace: true });
    messages.findOne.mockResolvedValue(
      message({ message_id: 'm-winner', content: 'hi' }),
    );
    const row = await service.create(
      actor(),
      't-1',
      { content: 'hi' },
      'key-1',
    );
    expect(row.message_id).toBe('m-winner');
    const expectedDedupe = createHash('sha256')
      .update(`t-1:key-1`)
      .digest('hex');
    const winnerLookup = (
      messages.findOne.mock.calls as Array<
        [{ where: { conversation_id: string; dedupe_key: string } }]
      >
    ).find((c) => c[0].where?.dedupe_key !== undefined);
    expect(winnerLookup?.[0].where).toEqual({
      conversation_id: 't-1',
      dedupe_key: expectedDedupe,
    });
    expect(messageEmRepo.insert).toHaveBeenCalled();
  });

  it('12. create audit carries author_role/visibility/length only — NEVER the message text', async () => {
    const { service, audit } = setup();
    await service.create(
      actor(),
      't-1',
      { content: 'secret-words-here', visibility: 'INTERNAL' },
      'key-1',
    );
    const call = auditCall(audit, 'support.message.create');
    expect(call).toBeDefined();
    expect(call?.payload).toEqual(
      expect.objectContaining({
        author_role: 'AGENT',
        visibility: 'INTERNAL',
        length: 17,
      }),
    );
    expect(JSON.stringify(call)).not.toContain('secret-words-here');
  });

  it('13. customer post fires the locked customer_reply notification (post-commit)', async () => {
    const { service, notify } = setup({ customerScope: true });
    await service.create(
      actor({ user_id: 'customer-1', permissions: ['support.ticket.reply'] }),
      't-1',
      { content: 'hi' },
      'key-1',
    );
    expect(notify).toHaveBeenCalledWith(
      'customer_reply',
      expect.objectContaining({ conversation_id: 't-1' }),
      expect.objectContaining({ user_id: 'customer-1' }),
    );
  });

  it('14. staff post never fires customer_reply', async () => {
    const { service, notify } = setup();
    await service.create(actor(), 't-1', { content: 'hi' }, 'key-1');
    expect(notify).not.toHaveBeenCalled();
  });

  it('25. same key + DIFFERENT content → 409 SUPPORT_IDEMPOTENCY_KEY_CONFLICT (never a duplicate row)', async () => {
    const { service, messageEmRepo } = setup({
      existing: message({ sender_id: 'agent-1', content: 'original' }),
    });
    await expect(
      service.create(actor(), 't-1', { content: 'changed' }, 'key-1'),
    ).rejects.toMatchObject({
      response: { error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT },
    });
    expect(messageEmRepo.insert).not.toHaveBeenCalled();
  });

  it('26. same key reused by a DIFFERENT author on the same conversation → 409 (principal conflict)', async () => {
    const { service, messageEmRepo } = setup({
      existing: message({ sender_id: 'someone-else', content: 'hi' }),
    });
    await expect(
      service.create(actor(), 't-1', { content: 'hi' }, 'key-1'),
    ).rejects.toMatchObject({
      response: { error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT },
    });
    expect(messageEmRepo.insert).not.toHaveBeenCalled();
  });

  it('27. concurrent race: winner has DIFFERENT content → 409 for the loser (no silent duplicate)', async () => {
    const { service } = setup({ uniqueRace: true });
    // race loser re-reads the winner via messages.findOne
    const s2 = setup({ uniqueRace: true });
    s2.messages.findOne.mockResolvedValue(
      message({ message_id: 'm-winner', content: 'other-text' }),
    );
    await expect(
      s2.service.create(actor(), 't-1', { content: 'hi' }, 'key-1'),
    ).rejects.toMatchObject({
      response: { error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT },
    });
    await expect(
      service.create(actor(), 't-1', { content: 'hi' }, 'key-1'),
    ).rejects.toBeDefined();
  });

  it('28. concurrent race: winner by a DIFFERENT author → 409 for the loser', async () => {
    const { service, messages } = setup({ uniqueRace: true });
    messages.findOne.mockResolvedValue(
      message({
        message_id: 'm-winner',
        sender_id: 'someone-else',
        content: 'hi',
      }),
    );
    await expect(
      service.create(actor(), 't-1', { content: 'hi' }, 'key-1'),
    ).rejects.toMatchObject({
      response: { error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT },
    });
  });
});

describe('SupportTicketMessagesService — edit / delete (OPS-046)', () => {
  it('15. edit OWN message updates content + edited_at, PRESERVING the row (same id/seq/author)', async () => {
    const { service, messageEmRepo } = setup({
      messageRow: message({ content: 'edited', edited_at: new Date() }),
    });
    const row = await service.edit(actor(), 't-1', 'm-1', {
      content: '  edited  ',
    });
    expect(row.message_id).toBe('m-1');
    expect(row.content).toBe('edited');
    expect(row.edited_at).not.toBeNull();
    expect(messageEmRepo.update).toHaveBeenCalledWith(
      { message_id: 'm-1' },
      expect.objectContaining({ content: 'edited' }),
    );
  });

  it('16. editing another actor message → 404 (creator-only; no existence leak)', async () => {
    const { service } = setup({
      messageRow: message({ sender_id: 'someone-else' }),
    });
    await expect(
      service.edit(actor(), 't-1', 'm-1', { content: 'hijack' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('17. edit audited with ticket/visibility/length — never the text', async () => {
    const { service, audit } = setup({
      messageRow: message({ content: 'new-secret-text' }),
    });
    await service.edit(actor(), 't-1', 'm-1', { content: 'new-secret-text' });
    const call = auditCall(audit, 'support.message.edit');
    expect(call).toBeDefined();
    expect(call?.payload).toEqual(
      expect.objectContaining({
        ticket_id: 't-1',
        visibility: 'CUSTOMER',
        length: 15,
      }),
    );
    expect(JSON.stringify(call)).not.toContain('new-secret-text');
  });

  it('18. editing an INTERNAL note still requires the locked note_internal permission (live re-check)', async () => {
    const { service } = setup({
      noteAllowed: false,
      messageRow: message({ visibility: 'INTERNAL' }),
    });
    await expect(
      service.edit(actor(), 't-1', 'm-1', { content: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('19. delete OWN message is a SOFT delete (deleted_at set, row preserved) + audited', async () => {
    const { service, messageEmRepo, audit } = setup();
    const out = await service.remove(actor(), 't-1', 'm-1');
    expect(out).toEqual({ deleted: true });
    const softDelete = (
      messageEmRepo.update.mock.calls as Array<
        [{ message_id: string }, { deleted_at: Date }]
      >
    ).find((c) => c[0]?.message_id === 'm-1');
    expect(softDelete?.[1].deleted_at).toBeInstanceOf(Date);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'support.message.delete' }),
    );
  });

  it('20. deleting another actor message → 404 (creator-only)', async () => {
    const { service } = setup({
      messageRow: message({ sender_id: 'someone-else' }),
    });
    await expect(service.remove(actor(), 't-1', 'm-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('SupportTicketMessagesService — read state (OPS-046)', () => {
  it('21. markRead bumps THIS actor participant last_read_at (update path, server-side timestamp)', async () => {
    const { service, participantEmRepo } = setup();
    const out = await service.markRead(actor(), 't-1');
    expect(out.last_read_at).toBeInstanceOf(Date);
    expect(participantEmRepo.update).toHaveBeenCalledWith(
      { conversation_id: 't-1', user_id: 'agent-1' },
      { last_read_at: out.last_read_at },
    );
    expect(participantEmRepo.insert).not.toHaveBeenCalled();
  });

  it('22. staff without a participant row gets one (role AGENT); customer path would get CUSTOMER', async () => {
    const { service, participantEmRepo } = setup();
    participantEmRepo.update.mockResolvedValue({ affected: 0 });
    await service.markRead(actor(), 't-1');
    expect(participantEmRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'AGENT', user_id: 'agent-1' }),
    );

    const customerSetup = setup({ customerScope: true });
    customerSetup.participantEmRepo.update.mockResolvedValue({ affected: 0 });
    await customerSetup.service.markRead(
      actor({ user_id: 'customer-1', permissions: ['support.ticket.read'] }),
      't-1',
    );
    expect(customerSetup.participantEmRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'CUSTOMER' }),
    );
  });

  it('23. markRead gates on `read` (works for customers, CLOSED included) — never on reply', async () => {
    const { service, authorize } = setup({ closed: true });
    await service.markRead(actor(), 't-1');
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'agent-1' }),
      't-1',
      'read',
    );
  });

  it('24. cross-org / foreign actors never reach the read marker (gate denial propagates)', async () => {
    const { service, participantEmRepo } = setup({
      authorizeError: new ForbiddenException({
        error_code: 'SUPPORT_CROSS_ORG',
      }),
    });
    await expect(service.markRead(actor(), 't-1')).rejects.toMatchObject({
      response: { error_code: 'SUPPORT_CROSS_ORG' },
    });
    expect(participantEmRepo.update).not.toHaveBeenCalled();
  });
});
