import { getMetadataArgsStorage } from 'typeorm';

import {
  CONVERSATION_TYPES,
  SUPPORT_ACTIVE_STATUSES,
  SUPPORT_REOPEN_SOURCES,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  SUPPORT_TICKET_TRANSITIONS,
} from './chat-conversation.entity';
import {
  MESSAGE_AUTHOR_ROLES,
  MESSAGE_VISIBILITIES,
} from './chat-message.entity';
import { PARTICIPANT_ROLES } from './conversation-participant.entity';
import { ChatConversation } from './chat-conversation.entity';
import { ChatMessage } from './chat-message.entity';
import { ConversationParticipant } from './conversation-participant.entity';
import { SupportCategory, SupportTicketEvent } from './support-taxonomy.entity';

/**
 * OPS-040 — validates the canonical Support entity contracts. These
 * constants are the source of truth for the OPS-042 state machine
 * (modeled on prescriptionEntity.foundation.spec.ts / PRE-004).
 */
describe('Support entity constants (OPS-040)', () => {
  it('every ticket status has a transition entry', () => {
    for (const s of SUPPORT_TICKET_STATUSES) {
      expect(SUPPORT_TICKET_TRANSITIONS).toHaveProperty(s);
      expect(Array.isArray(SUPPORT_TICKET_TRANSITIONS[s])).toBe(true);
    }
    expect(Object.keys(SUPPORT_TICKET_TRANSITIONS).length).toBe(
      SUPPORT_TICKET_STATUSES.length,
    );
  });

  it('all valid transitions point to defined statuses (no invented states)', () => {
    const all = new Set<string>(SUPPORT_TICKET_STATUSES);
    for (const from of SUPPORT_TICKET_STATUSES) {
      for (const to of SUPPORT_TICKET_TRANSITIONS[from]) {
        expect(all.has(to)).toBe(true);
      }
    }
  });

  it('closed-ish states (RESOLVED/CLOSED) may ONLY close or explicitly reopen', () => {
    expect([...SUPPORT_TICKET_TRANSITIONS.RESOLVED].sort()).toEqual([
      'CLOSED',
      'OPEN',
    ]);
    expect([...SUPPORT_TICKET_TRANSITIONS.CLOSED]).toEqual(['OPEN']);
    expect(SUPPORT_REOPEN_SOURCES).toEqual(['RESOLVED', 'CLOSED']);
    // NEW may not bypass triage straight to a resolution state.
    expect(SUPPORT_TICKET_TRANSITIONS.NEW).toEqual([
      'OPEN',
      'IN_PROGRESS',
      'WAITING_USER',
    ]);
  });

  it('active statuses (open-case uniqueness scope) are exactly the non-resolved/non-closed ones', () => {
    expect([...SUPPORT_ACTIVE_STATUSES].sort()).toEqual([
      'IN_PROGRESS',
      'NEW',
      'OPEN',
      'WAITING_USER',
    ]);
    for (const s of SUPPORT_ACTIVE_STATUSES) {
      expect(SUPPORT_TICKET_STATUSES).toContain(s);
    }
  });

  it('controlled vocabularies are exact (no free-form status/type)', () => {
    expect([...SUPPORT_TICKET_PRIORITIES]).toEqual([
      'LOW',
      'NORMAL',
      'HIGH',
      'URGENT',
    ]);
    // OPS-082 — `doctor_patient` joins the (still CHECK-constrained) type
    // vocabulary; the support_ticket semantics are untouched.
    expect([...CONVERSATION_TYPES]).toEqual([
      'support_ticket',
      'doctor_patient',
    ]);
    expect([...MESSAGE_VISIBILITIES]).toEqual([
      'CUSTOMER',
      'INTERNAL',
      'SYSTEM',
    ]);
    expect([...MESSAGE_AUTHOR_ROLES]).toEqual([
      'CUSTOMER',
      'AGENT',
      'SYSTEM',
      'DOCTOR',
    ]);
    expect([...PARTICIPANT_ROLES]).toEqual(['CUSTOMER', 'AGENT', 'SUPERVISOR']);
  });

  it('entity metadata: lifecycle columns carry the locked defaults and nullability', () => {
    const columns = getMetadataArgsStorage().columns.filter(
      (c) => c.target === ChatConversation,
    );
    const byProp = (name: string) =>
      columns.find((c) => c.propertyName === name);
    expect(byProp('status')?.options.default).toBe('NEW');
    expect(byProp('priority')?.options.default).toBe('NORMAL');
    expect(byProp('escalated')?.options.default).toBe(false);
    expect(byProp('type')?.options.default).toBe('support_ticket');
    expect(byProp('subject')?.options.nullable).toBe(true);
    expect(byProp('assignee_id')?.options.nullable).toBe(true);
    expect(byProp('organization_id')?.options.nullable).toBe(true);
    expect(byProp('opened_by')?.options.nullable).toBe(true);
    expect(byProp('deleted_at')?.options.nullable).toBe(true);
    expect(byProp('subject')?.options.length).toBe(200);
  });

  it('entity metadata: message/participant CHECK vocabularies + soft-delete present', () => {
    const checks = getMetadataArgsStorage().checks;
    const names = (target: object) =>
      checks.filter((c) => c.target === target).map((c) => c.name);
    expect(names(ChatConversation)).toEqual(
      expect.arrayContaining([
        'CHK_support_conversation_type',
        'CHK_support_ticket_status',
        'CHK_support_ticket_priority',
      ]),
    );
    expect(names(ChatMessage)).toEqual(
      expect.arrayContaining([
        'CHK_support_message_visibility',
        'CHK_support_message_author_role',
      ]),
    );
    expect(names(ConversationParticipant)).toEqual(
      expect.arrayContaining(['CHK_support_participant_role']),
    );

    const msgCols = getMetadataArgsStorage().columns.filter(
      (c) => c.target === ChatMessage,
    );
    const msgProp = (name: string) =>
      msgCols.find((c) => c.propertyName === name);
    expect(msgProp('visibility')?.options.default).toBe('CUSTOMER');
    expect(msgProp('author_role')?.options.default).toBe('CUSTOMER');
    expect(msgProp('deleted_at')?.options.nullable).toBe(true); // soft delete only
    expect(msgProp('edited_at')?.options.nullable).toBe(true);
    expect(msgProp('conversation_seq')?.options.type).toBe('bigint');

    const pCols = getMetadataArgsStorage().columns.filter(
      (c) => c.target === ConversationParticipant,
    );
    expect(
      pCols.find((c) => c.propertyName === 'last_read_at')?.options.nullable,
    ).toBe(true);
    expect(pCols.find((c) => c.propertyName === 'role')?.options.default).toBe(
      'CUSTOMER',
    );
  });

  it('taxonomy entities: category slug unique + tree self-ref, ticket events carry before/after', () => {
    const catCols = getMetadataArgsStorage().columns.filter(
      (c) => c.target === SupportCategory,
    );
    expect(catCols.find((c) => c.propertyName === 'slug')?.options.unique).toBe(
      true,
    );
    expect(
      catCols.find((c) => c.propertyName === 'parent_id')?.options.nullable,
    ).toBe(true);
    expect(
      catCols.find((c) => c.propertyName === 'enabled')?.options.default,
    ).toBe(true);

    const eventCols = getMetadataArgsStorage().columns.filter(
      (c) => c.target === SupportTicketEvent,
    );
    expect(
      eventCols.find((c) => c.propertyName === 'before')?.options.nullable,
    ).toBe(true);
    expect(
      eventCols.find((c) => c.propertyName === 'after')?.options.nullable,
    ).toBe(true);
  });
});
