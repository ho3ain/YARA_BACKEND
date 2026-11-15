import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import {
  assertCaseReadAccess,
  assertConversationTransition,
  assertMessageDeliveryTransition,
  normalizeConversationStatus,
  unwrapRow,
} from '../consultation.constants';
import { RlsContextService } from '../../security/services/rls-context.service';
import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { ConsultationEventsService } from './consultation-events.service';

/**
 * Communication service — conversation time-window enforcement.
 *
 * Conversation is backend-enforced closed when session ends.
 * Messages after close are rejected. Closed conversations cannot reopen.
 * Message delivery states: ACCEPTED → SENT → DELIVERED → READ.
 */
@Injectable()
export class CommunicationService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rls: RlsContextService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    private readonly events: ConsultationEventsService,
  ) {}

  /**
   * Runs work in a transaction with BOTH the RLS actor (app.user_id) and the
   * service context. Pre-existing service_case tables are actor-scoped
   * (the actor must be a case participant); new Phase 5 tables are
   * service-context scoped. Setting both keeps RLS enforcement intact.
   */
  private async withActor<T>(
    actorUserId: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.rls_service', $2, true)`,
        [actorUserId, 'consultation-lifecycle-ops'],
      );
      return fn(manager);
    });
  }

  async sendMessage(input: {
    conversationId: string;
    senderUserId: string;
    senderRole: string;
    content: string;
    dedupeKey?: string;
    messageType?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.senderUserId, async (manager) => {
      // Load conversation with lock
      const convRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.conversations WHERE conversation_id = $1 FOR UPDATE`,
        [input.conversationId],
      );
      if (convRows.length === 0) {
        throw new NotFoundException('CONVERSATION_NOT_FOUND');
      }
      const conversation = convRows[0];

      // Time-window enforcement: closed conversations reject new messages
      if (
        conversation.status === 'CLOSED' ||
        conversation.status === 'ARCHIVED'
      ) {
        throw new ConflictException('CONVERSATION_CLOSED');
      }

      // Verify sender is participant (patient or assigned provider)
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT case_id, patient_user_id, assigned_provider_user_id, status
         FROM service_case.service_cases WHERE case_id = $1`,
        [conversation.case_id],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const serviceCase = caseRows[0];
      const isPatient = serviceCase.patient_user_id === input.senderUserId;
      const isProvider =
        serviceCase.assigned_provider_user_id === input.senderUserId;
      if (!isPatient && !isProvider) {
        throw new ForbiddenException('NOT_CONVERSATION_PARTICIPANT');
      }

      // Verify session is active (not completed/cancelled)
      if (
        serviceCase.status === 'completed' ||
        serviceCase.status === 'cancelled'
      ) {
        throw new ConflictException('SESSION_ENDED');
      }

      // Idempotency: check dedupe_key
      if (input.dedupeKey) {
        const existing = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM service_case.messages
           WHERE conversation_id = $1 AND dedupe_key = $2
           LIMIT 1`,
          [input.conversationId, input.dedupeKey],
        );
        if (existing.length > 0) {
          return existing[0];
        }
      }

      // Get next sequence
      const seqRows = await manager.query<Record<string, unknown>[]>(
        `SELECT COALESCE(MAX(conversation_seq), 0) + 1 AS next_seq
         FROM service_case.messages WHERE conversation_id = $1`,
        [input.conversationId],
      );
      const nextSeq = seqRows[0].next_seq as number;

      // Encrypt content using AES-GCM (MEDICAL_DATA_KEY)
      const contentEncrypted = this.encryption.encrypt(input.content);

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO service_case.messages
           (conversation_id, case_id, sender_user_id, sender_role,
            message_type, content_encrypted, conversation_seq,
            dedupe_key, delivery_state, sent_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACCEPTED', now())
         RETURNING *`,
        [
          input.conversationId,
          conversation.case_id,
          input.senderUserId,
          input.senderRole,
          input.messageType ?? 'text',
          contentEncrypted,
          nextSeq,
          input.dedupeKey ?? null,
        ],
      );

      // Update conversation last_message_seq
      await manager.query(
        `UPDATE service_case.conversations
         SET last_message_seq = $2, updated_at = now()
         WHERE conversation_id = $1`,
        [input.conversationId, nextSeq],
      );

      const message = unwrapRow(rows);

      // Audit
      await this.audit.log({
        entityType: 'message',
        entityId: message.message_id as string,
        action: 'message.sent',
        userId: input.senderUserId,
        payload: {
          conversation_id: input.conversationId,
          case_id: conversation.case_id,
        },
        entityManager: manager,
      });

      // Event
      const recipientId = isPatient
        ? serviceCase.assigned_provider_user_id
        : serviceCase.patient_user_id;
      if (recipientId) {
        await this.events.messageSent(manager, {
          caseId: conversation.case_id as string,
          recipientUserId: recipientId as string,
          messageId: message.message_id as string,
          conversationId: input.conversationId,
        });
      }

      return message;
    });
  }

  async markDelivered(input: {
    messageId: string;
    conversationId: string;
    actorUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.messages WHERE message_id = $1 FOR UPDATE`,
        [input.messageId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('MESSAGE_NOT_FOUND');
      }
      const message = unwrapRow(rows);
      // Messages are inserted as ACCEPTED. Delivery implies the message was
      // sent, so walk ACCEPTED -> SENT -> DELIVERED within this transaction
      // to keep the state machine intact.
      if (message.delivery_state === 'ACCEPTED') {
        assertMessageDeliveryTransition('ACCEPTED', 'SENT');
        await manager.query(
          `UPDATE service_case.messages
           SET delivery_state = 'SENT', sent_at = now()
           WHERE message_id = $1`,
          [input.messageId],
        );
        message.delivery_state = 'SENT';
      }
      assertMessageDeliveryTransition(
        message.delivery_state as
          'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED',
        'DELIVERED',
      );

      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE service_case.messages
         SET delivery_state = 'DELIVERED', delivered_at = now()
         WHERE message_id = $1
         RETURNING *`,
        [input.messageId],
      );

      // Event
      await this.events.messageDelivered(manager, {
        caseId: message.case_id as string,
        recipientUserId: message.sender_user_id as string,
        messageId: input.messageId,
      });

      return unwrapRow(updated);
    });
  }

  async markRead(input: {
    messageId: string;
    readerUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.readerUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.messages WHERE message_id = $1 FOR UPDATE`,
        [input.messageId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('MESSAGE_NOT_FOUND');
      }
      const message = unwrapRow(rows);
      // Cannot mark own message as read
      if (message.sender_user_id === input.readerUserId) {
        throw new ForbiddenException('CANNOT_READ_OWN_MESSAGE');
      }
      assertMessageDeliveryTransition(
        message.delivery_state as
          'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED',
        'READ',
      );

      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE service_case.messages
         SET delivery_state = 'READ', read_at = now()
         WHERE message_id = $1
         RETURNING *`,
        [input.messageId],
      );

      // Event
      await this.events.messageRead(manager, {
        caseId: message.case_id as string,
        recipientUserId: message.sender_user_id as string,
        messageId: input.messageId,
      });

      return unwrapRow(updated);
    });
  }

  async closeConversation(input: {
    conversationId: string;
    reason: string;
    actorUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.conversations WHERE conversation_id = $1 FOR UPDATE`,
        [input.conversationId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('CONVERSATION_NOT_FOUND');
      }
      const conversation = rows[0];
      assertConversationTransition(
        normalizeConversationStatus(conversation.status as string),
        'CLOSED',
      );

      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE service_case.conversations
         SET status = 'CLOSED', closed_at = now(), close_reason = $2,
             updated_at = now()
         WHERE conversation_id = $1
         RETURNING *`,
        [input.conversationId, input.reason],
      );

      // Audit
      await this.audit.log({
        entityType: 'conversation',
        entityId: input.conversationId,
        action: 'conversation.closed',
        userId: input.actorUserId,
        payload: { reason: input.reason },
        entityManager: manager,
      });

      // Event — recipient is the other participant (must be a real user id
      // for the outbox FK; never the case id).
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [conversation.case_id],
      );
      const otherParticipant =
        caseRows[0]?.patient_user_id === input.actorUserId
          ? caseRows[0]?.assigned_provider_user_id
          : caseRows[0]?.patient_user_id;
      if (otherParticipant) {
        await this.events.conversationClosed(manager, {
          caseId: conversation.case_id as string,
          recipientUserId: otherParticipant as string,
          conversationId: input.conversationId,
          reason: input.reason,
        });
      }

      return unwrapRow(updated);
    });
  }

  async listMessages(input: {
    conversationId: string;
    requesterUserId: string;
    requesterRole: string;
    limit?: number;
    offset?: number;
  }): Promise<{ messages: Record<string, unknown>[]; total: number }> {
    return this.withActor(input.requesterUserId, async (manager) => {
      // Verify requester is a participant of the owning case (or admin).
      const convRows = await manager.query<Record<string, unknown>[]>(
        `SELECT case_id FROM service_case.conversations WHERE conversation_id = $1`,
        [input.conversationId],
      );
      if (convRows.length === 0) {
        throw new NotFoundException('CONVERSATION_NOT_FOUND');
      }
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [convRows[0].case_id],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      assertCaseReadAccess(
        caseRows[0],
        input.requesterUserId,
        input.requesterRole,
      );

      const limit = input.limit ?? 50;
      const offset = input.offset ?? 0;

      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.messages
         WHERE conversation_id = $1
         ORDER BY conversation_seq ASC
         LIMIT $2 OFFSET $3`,
        [input.conversationId, limit, offset],
      );

      const countRows = await manager.query<Record<string, unknown>[]>(
        `SELECT COUNT(*)::int AS total FROM service_case.messages
         WHERE conversation_id = $1`,
        [input.conversationId],
      );

      return { messages: rows, total: countRows[0].total as number };
    });
  }
}
