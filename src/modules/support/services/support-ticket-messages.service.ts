import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { QueryFailedError } from 'typeorm';
import { createHash } from 'crypto';

import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { ChatMessage } from '../../../entities/communication/chat-message.entity';
import { ConversationParticipant } from '../../../entities/communication/conversation-participant.entity';
import { AuditService } from '../../audit/services/audit.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SupportTicketsService } from './support-tickets.service';
import { SupportAccessPolicyService } from './support-access-policy.service';
import { SupportNotificationService } from './support-notification.service';
import { DoctorConversationPolicy } from '../../doctor/services/doctorConversationPolicy.service';
import { UserRole } from '../../auth/enums/user-role.enum';

/** Stable codes — implemented here, documented in OpenAPI (OPS-046). */
export const SUPPORT_IDEMPOTENCY_KEY_REQUIRED =
  'SUPPORT_IDEMPOTENCY_KEY_REQUIRED';
export const SUPPORT_MESSAGE_VISIBILITY_INVALID =
  'SUPPORT_MESSAGE_VISIBILITY_INVALID';
export const SUPPORT_MESSAGE_NOT_AUTHOR = 'SUPPORT_MESSAGE_NOT_AUTHOR';
export const SUPPORT_MESSAGE_EMPTY_CODE = 'SUPPORT_MESSAGE_EMPTY';
export const SUPPORT_IDEMPOTENCY_KEY_CONFLICT =
  'SUPPORT_IDEMPOTENCY_KEY_CONFLICT';
export const SUPPORT_MESSAGE_TOO_LONG = 'SUPPORT_MESSAGE_TOO_LONG';

/** Bounded normalized content (same bound as the OpenAPI contract). */
export const SUPPORT_MESSAGE_MAX_LENGTH = 5000;

/**
 * Client-selectable visibilities. SYSTEM is server-only (lifecycle facts
 * written by the state machine / mutations service) and is NEVER accepted
 * from a client — attempts are rejected before any write.
 */
const CLIENT_VISIBILITIES = ['CUSTOMER', 'INTERNAL'] as const;
export type ClientMessageVisibility = (typeof CLIENT_VISIBILITIES)[number];

function isPgUniqueViolation(error: unknown, constraint: string): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const pgError = error.driverError as { code?: string; constraint?: string };
  return (
    pgError?.code === '23505' &&
    typeof pgError?.constraint === 'string' &&
    pgError.constraint.includes(constraint)
  );
}

/**
 * OPS-046 — message WRITE surface (create / edit / soft-delete) + the
 * per-actor read marker.
 *
 * Authorization reuses the ONE gate (SupportTicketsService.authorizeTicket —
 * the route-policy coverage test holds that invariant):
 *   - CUSTOMER visibility  → the `reply` operation (customer relationship OR
 *     staff `support.ticket.reply`; CLOSED tickets deny with
 *     SUPPORT_TICKET_CLOSED — staff included);
 *   - INTERNAL visibility  → additionally `note_internal` via the locked
 *     permission `support.ticket.note_internal` (migration 1792000000001 —
 *     the roadmap's `support.note.write_internal` spelling was NOT merged;
 *     the locked name wins).
 *
 * author_role is SERVER-DERIVED (customer scope ⇒ CUSTOMER, staff ⇒ AGENT);
 * the client never chooses it. conversation_seq is assigned under a
 * conversation row lock with MAX()+1 (no timestamps, no randomness); the
 * UQ_support_message_seq index is the integrity backstop and
 * UQ_support_message_dedupe makes a retried Idempotency-Key resolve to the
 * SAME single row (fast-path re-read + 23505 catch, both inside the
 * transaction). SYSTEM is rejected at the door.
 *
 * Audits carry metadata ONLY (author_role / visibility / length / ids) —
 * never the message text (Phase-4 standing rule).
 */
@Injectable()
export class SupportTicketMessagesService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(ChatMessage)
    private readonly messages: Repository<ChatMessage>,
    @InjectRepository(ConversationParticipant)
    private readonly participants: Repository<ConversationParticipant>,
    private readonly supportTickets: SupportTicketsService,
    private readonly policy: SupportAccessPolicyService,
    private readonly audit: AuditService,
    private readonly notifications: SupportNotificationService,
    private readonly doctorPolicy: DoctorConversationPolicy,
  ) {}

  /**
   * Retry-safety key: the client Idempotency-Key scoped to THIS conversation
   * and hashed to fit the varchar(64) `dedupe_key` column exactly.
   */
  private dedupeKey(ticketId: string, idempotencyKey: string): string {
    return createHash('sha256')
      .update(`${ticketId}:${idempotencyKey}`)
      .digest('hex');
  }

  private normalizeContent(raw: string): string {
    const content = raw.trim();
    if (content.length === 0) {
      throw new BadRequestException({
        error_code: SUPPORT_MESSAGE_EMPTY_CODE,
        message: 'Message content must not be empty',
      });
    }
    if (content.length > SUPPORT_MESSAGE_MAX_LENGTH) {
      throw new BadRequestException({
        error_code: SUPPORT_MESSAGE_TOO_LONG,
        message: `Message content must not exceed ${SUPPORT_MESSAGE_MAX_LENGTH} characters`,
      });
    }
    return content;
  }

  async create(
    actor: AuthenticatedUser,
    ticketId: string,
    input: { content: string; visibility?: ClientMessageVisibility },
    idempotencyKey: string | undefined,
  ): Promise<ChatMessage> {
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new BadRequestException({
        error_code: SUPPORT_IDEMPOTENCY_KEY_REQUIRED,
        message: 'An Idempotency-Key header is required to post a message',
      });
    }
    const visibility: ClientMessageVisibility = input.visibility ?? 'CUSTOMER';
    if (!(CLIENT_VISIBILITIES as readonly string[]).includes(visibility)) {
      // SYSTEM (or any other spelling) is never client-selectable.
      throw new BadRequestException({
        error_code: SUPPORT_MESSAGE_VISIBILITY_INVALID,
        message:
          'visibility must be CUSTOMER or INTERNAL (SYSTEM is server-only)',
      });
    }
    const content = this.normalizeContent(input.content ?? '');

    // ONE gate: reply eligibility (relationship / reply permission /
    // CLOSED-blocks-reply / cross-org). Denials are deny-audited inside.
    const { ticket, decision } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'reply',
    );

    const isDoctorThread = ticket.type === 'doctor_patient';
    if (isDoctorThread && visibility === 'INTERNAL') {
      await this.audit.log({
        entityType: 'support.ticket',
        entityId: ticket.conversation_id,
        action: 'doctor.conversation.access_denied',
        userId: actor.user_id,
        result: 'denied',
        payload: {
          operation: 'reply',
          reason: 'DOCTOR_CONVERSATION_INTERNAL_FORBIDDEN',
          thread_type: 'doctor_patient',
        },
      });
      throw new ForbiddenException({
        error_code: 'DOCTOR_CONVERSATION_INTERNAL_FORBIDDEN',
        message:
          'Doctor-patient messages are always visible to the patient; INTERNAL notes do not exist in this conversation',
      });
    }

    if (visibility === 'INTERNAL') {
      // Locked permission name — decide() re-checks membership + LIVE
      // permissions and fails closed. Note: allowedActions() exposes
      // add_internal_note on CLOSED tickets too (team workflow artifact),
      // so only `reply` is status-gated — mirrored here.
      const noteDecision = await this.policy.decide(
        actor,
        ticket,
        'note_internal',
      );
      if (!noteDecision.allowed) {
        await this.audit.log({
          entityType: 'support.ticket',
          entityId: ticket.conversation_id,
          action: 'support.access_denied',
          userId: actor.user_id,
          result: 'denied',
          payload: {
            operation: 'note_internal',
            reason: noteDecision.reason ?? 'SUPPORT_FORBIDDEN',
          },
        });
        throw new ForbiddenException({
          error_code: noteDecision.reason ?? 'SUPPORT_FORBIDDEN',
          message: 'You are not allowed to write internal notes',
        });
      }
    }

    // OPS-082 — author identity is the ACTOR's own role (doctor → DOCTOR,
    // patient → CUSTOMER); a doctor is never an AGENT and support staff can
    // never author here (the gate 404s).
    const authorRole = isDoctorThread
      ? actor.role === UserRole.DOCTOR
        ? 'DOCTOR'
        : 'CUSTOMER'
      : decision.customerScope
        ? 'CUSTOMER'
        : 'AGENT';
    const dedupe = this.dedupeKey(
      ticket.conversation_id,
      idempotencyKey.trim(),
    );

    const inserted = await this.dataSource
      .transaction(async (em) => {
        // Serialize seq assignment per conversation (row lock — no timestamps,
        // no randomness; the unique index is the integrity backstop).
        await em
          .getRepository(ChatConversation)
          .createQueryBuilder('t')
          .setLock('pessimistic_write')
          .where('t.conversation_id = :id', { id: ticket.conversation_id })
          .getOne();

        // Fast path: a retry (same Idempotency-Key) resolves to the SAME row
        // ONLY when it is the SAME principal replaying the SAME payload —
        // OPS-047 conflict semantics: different content under the same key,
        // or a key reused by a DIFFERENT author on this conversation, is a
        // 409 — never a silent replay or a duplicate row.
        const existing = await em.getRepository(ChatMessage).findOne({
          where: {
            conversation_id: ticket.conversation_id,
            dedupe_key: dedupe,
          },
        });
        if (existing) {
          if (existing.sender_id !== actor.user_id) {
            throw new ConflictException({
              error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT,
              message:
                'This Idempotency-Key was already used by a different author on this ticket',
            });
          }
          if (existing.content !== content) {
            throw new ConflictException({
              error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT,
              message:
                'This Idempotency-Key was already used with different content on this ticket',
            });
          }
          return existing.message_id;
        }

        const maxRow = await em
          .getRepository(ChatMessage)
          .createQueryBuilder('m')
          .select('COALESCE(MAX(m.conversation_seq), 0)', 'max_seq')
          .where('m.conversation_id = :id', { id: ticket.conversation_id })
          .getRawOne<{ max_seq: string | number }>();
        const nextSeq = Number(maxRow?.max_seq ?? 0) + 1;

        const row = await em.getRepository(ChatMessage).insert({
          conversation_id: ticket.conversation_id,
          sender_id: actor.user_id,
          content,
          message_type: 'text',
          visibility,
          author_role: authorRole,
          conversation_seq: nextSeq,
          dedupe_key: dedupe,
        });
        const messageId = row.identifiers[0].message_id as string;

        // The inbox sorts by updated_at — a new message keeps the ticket fresh.
        await em
          .getRepository(ChatConversation)
          .update(
            { conversation_id: ticket.conversation_id },
            { updated_at: new Date() },
          );

        // Same-transaction audit — metadata only, NEVER the text.
        await this.audit.log({
          entityType: 'support.ticket',
          entityId: ticket.conversation_id,
          action: 'support.message.create',
          userId: actor.user_id,
          result: 'allowed',
          organizationId: ticket.organization_id ?? undefined,
          payload: {
            message_id: messageId,
            author_role: authorRole,
            visibility,
            length: content.length,
            has_attachment: false,
          },
          entityManager: em,
        });
        return messageId;
      })
      .catch(async (error: unknown) => {
        // Concurrent retries race past the fast path onto the unique index —
        // the loser re-reads the winner's row and applies the SAME conflict
        // semantics (exactly-once for identical replays, 409 otherwise).
        if (isPgUniqueViolation(error, 'UQ_support_message_dedupe')) {
          const winner = await this.messages.findOne({
            where: {
              conversation_id: ticket.conversation_id,
              dedupe_key: dedupe,
            },
          });
          if (winner && winner.sender_id === actor.user_id) {
            if (winner.content === content) {
              return winner.message_id;
            }
            throw new ConflictException({
              error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT,
              message:
                'This Idempotency-Key was already used with different content on this ticket',
            });
          }
          if (winner) {
            throw new ConflictException({
              error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT,
              message:
                'This Idempotency-Key was already used by a different author on this ticket',
            });
          }
        }
        throw error;
      });

    const message = await this.messages.findOne({
      where: { message_id: inserted },
    });
    if (!message) {
      throw new NotFoundException('Message not found after write');
    }

    // Post-commit fan-out (best-effort). support_ticket threads use the
    // locked OPS-044 event vocabulary; doctor_patient threads notify the
    // OTHER party through the same truthful in-app creator (doctor-authored
    // → the patient, patient-authored → the doctor).
    if (isDoctorThread) {
      await this.doctorPolicy.notifyPeer(
        ticket,
        actor.user_id,
        authorRole === 'DOCTOR',
        message.message_id,
      );
    } else if (authorRole === 'CUSTOMER') {
      await this.notifications.notify('customer_reply', ticket, actor);
    }

    return message;
  }

  /** Load the message within the ticket scope; hidden/deleted → 404. */
  private async loadOwnMessage(
    actor: AuthenticatedUser,
    ticketId: string,
    messageId: string,
  ): Promise<ChatMessage> {
    const message = await this.messages.findOne({
      where: {
        message_id: messageId,
        conversation_id: ticketId,
        sender_id: actor.user_id,
      },
    });
    if (!message || message.deleted_at) {
      throw new NotFoundException('Message not found');
    }
    return message;
  }

  private async gateEdit(
    actor: AuthenticatedUser,
    ticketId: string,
    messageId: string,
  ): Promise<{ ticket: ChatConversation; message: ChatMessage }> {
    const { ticket } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'reply',
    );
    const message = await this.loadOwnMessage(actor, ticketId, messageId);
    if (message.visibility === 'INTERNAL') {
      // Editing an internal note still requires the locked permission
      // (tokens outlive grant changes — LIVE re-check, fail closed).
      const noteDecision = await this.policy.decide(
        actor,
        ticket,
        'note_internal',
      );
      if (!noteDecision.allowed) {
        throw new ForbiddenException({
          error_code: noteDecision.reason ?? 'SUPPORT_FORBIDDEN',
          message: 'You are not allowed to edit internal notes',
        });
      }
    }
    return { ticket, message };
  }

  async edit(
    actor: AuthenticatedUser,
    ticketId: string,
    messageId: string,
    input: { content: string },
  ): Promise<ChatMessage> {
    const content = this.normalizeContent(input.content ?? '');
    const { ticket, message } = await this.gateEdit(actor, ticketId, messageId);

    // The row is PRESERVED (same message_id / seq / author) — an edit never
    // rewrites history, only marks it.
    await this.dataSource.transaction(async (em) => {
      await em
        .getRepository(ChatMessage)
        .update(
          { message_id: message.message_id },
          { content, edited_at: new Date() },
        );
      await this.audit.log({
        entityType: 'support.message',
        entityId: message.message_id,
        action: 'support.message.edit',
        userId: actor.user_id,
        result: 'allowed',
        organizationId: ticket.organization_id ?? undefined,
        payload: {
          ticket_id: ticket.conversation_id,
          visibility: message.visibility,
          length: content.length,
        },
        entityManager: em,
      });
    });

    return (await this.messages.findOne({
      where: { message_id: message.message_id },
    })) as ChatMessage;
  }

  async remove(
    actor: AuthenticatedUser,
    ticketId: string,
    messageId: string,
  ): Promise<{ deleted: true }> {
    const { ticket, message } = await this.gateEdit(actor, ticketId, messageId);

    // Soft delete — messages are never physically removed; the thread
    // queries already exclude deleted_at IS NOT NULL rows.
    await this.dataSource.transaction(async (em) => {
      await em
        .getRepository(ChatMessage)
        .update({ message_id: message.message_id }, { deleted_at: new Date() });
      await this.audit.log({
        entityType: 'support.message',
        entityId: message.message_id,
        action: 'support.message.delete',
        userId: actor.user_id,
        result: 'allowed',
        organizationId: ticket.organization_id ?? undefined,
        payload: {
          ticket_id: ticket.conversation_id,
          visibility: message.visibility,
          length: message.content.length,
        },
        entityManager: em,
      });
    });

    return { deleted: true };
  }

  /**
   * Per-actor read marker (server-side): bumps THIS actor's participant
   * `last_read_at` to now(). Staff without a participant row yet get one
   * (role AGENT); the customer row exists since ticket creation.
   */
  async markRead(
    actor: AuthenticatedUser,
    ticketId: string,
  ): Promise<{ last_read_at: Date }> {
    const { ticket, decision } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'read',
    );

    const now = new Date();
    const result = await this.dataSource.transaction(async (em) => {
      const update = await em.getRepository(ConversationParticipant).update(
        {
          conversation_id: ticket.conversation_id,
          user_id: actor.user_id,
        },
        { last_read_at: now },
      );
      if ((update.affected ?? 0) > 0) {
        return true;
      }
      await em
        .getRepository(ConversationParticipant)
        .insert({
          conversation_id: ticket.conversation_id,
          user_id: actor.user_id,
          role: decision.customerScope ? 'CUSTOMER' : 'AGENT',
          last_read_at: now,
        })
        .catch((error: unknown) => {
          // Raced with another actor's upsert — the row exists; ignore only
          // that specific outcome.
          if (isPgUniqueViolation(error, 'PK_')) {
            return undefined;
          }
          throw error;
        });
      return true;
    });

    return result ? { last_read_at: now } : { last_read_at: now };
  }
}
