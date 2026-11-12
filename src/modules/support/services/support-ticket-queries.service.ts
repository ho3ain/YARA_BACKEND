import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { ChatMessage } from '../../../entities/communication/chat-message.entity';
import { ConversationParticipant } from '../../../entities/communication/conversation-participant.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import type {
  ConversationType,
  SupportTicketPriority,
  SupportTicketStatus,
} from '../../../entities/communication/chat-conversation.entity';
import type { SupportSortOrder } from '../dto/support-ticket-query.dto';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../../audit/services/audit.service';
import { SupportAccessPolicyService } from './support-access-policy.service';
import { SupportTicketsService } from './support-tickets.service';

/**
 * Message visibilities a viewer may see (OPS-043 read contract, enforced in
 * the DATA-ACCESS layer — never a UI filter):
 *   customer → CUSTOMER + SYSTEM (server-written lifecycle facts about their
 *              OWN ticket; INTERNAL notes are NEVER included),
 *   staff    → CUSTOMER + INTERNAL + SYSTEM (support.ticket.reply /
 *              note_internal still gate WRITING, per OPS-041/046 policy).
 */
export function visibleVisibilities(customerScope: boolean): string[] {
  return customerScope
    ? ['CUSTOMER', 'SYSTEM']
    : ['CUSTOMER', 'INTERNAL', 'SYSTEM'];
}

const TICKET_LIST_COLUMNS = [
  't.conversation_id',
  't.subject',
  't.status',
  't.priority',
  't.category_id',
  't.assignee_id',
  't.escalated',
  't.created_at',
  't.updated_at',
];

const MESSAGE_COLUMNS = [
  'm.message_id',
  'm.conversation_seq',
  'm.sender_id',
  'm.content',
  'm.message_type',
  'm.visibility',
  'm.author_role',
  'm.sent_at',
  'm.edited_at',
];

/** Deterministic order for every sort mode (stable pages, no shuffling). */
const SORT_COLUMNS: Record<
  SupportSortOrder,
  { col: string; dir: 'ASC' | 'DESC' }
> = {
  updated_desc: { col: 't.updated_at', dir: 'DESC' },
  updated_asc: { col: 't.updated_at', dir: 'ASC' },
  created_desc: { col: 't.created_at', dir: 'DESC' },
  created_asc: { col: 't.created_at', dir: 'ASC' },
};

/**
 * OPS-043 — the read surface (list / detail / message thread).
 *
 * EVERY id-based path re-enters SupportTicketsService.authorizeTicket (the
 * ONE gate — the route-policy coverage spec holds this invariant). The LIST
 * scope is server-derived: staff org memberships + the customer-first rule
 * of SupportAccessPolicy (opened_by / explicit CUSTOMER participant). A
 * client filter only ever NARROWS that scope; organization_id is not a
 * parameter anywhere.
 *
 * Bounded by construction: server-side page/limit with MAX 100, cursor
 * (before_seq) message pages with MAX 100, a bounded messages preview on
 * detail. No endpoint loads an unbounded set. Query count per request is
 * CONSTANT relative to the number of tickets returned (no N+1 — asserted by
 * scripts/ops-043-e2e.mjs).
 */
@Injectable()
export class SupportTicketQueriesService {
  constructor(
    @InjectRepository(ChatConversation)
    private readonly tickets: Repository<ChatConversation>,
    @InjectRepository(ChatMessage)
    private readonly messages: Repository<ChatMessage>,
    @InjectRepository(ConversationParticipant)
    private readonly participants: Repository<ConversationParticipant>,
    private readonly supportTickets: SupportTicketsService,
    private readonly policy: SupportAccessPolicyService,
    private readonly audit: AuditService,
  ) {}

  async listTickets(
    actor: AuthenticatedUser,
    dto: {
      type?: ConversationType;
      q?: string;
      status?: SupportTicketStatus[];
      priority?: SupportTicketPriority[];
      category?: string;
      assignee?: string;
      has_unread?: boolean;
      escalated?: boolean;
      updated_from?: string;
      updated_to?: string;
      sort?: SupportSortOrder;
      page?: number;
      limit?: number;
    },
  ): Promise<{
    total: number;
    page: number;
    limit: number;
    items: Array<
      Pick<
        ChatConversation,
        | 'conversation_id'
        | 'subject'
        | 'status'
        | 'priority'
        | 'category_id'
        | 'assignee_id'
        | 'escalated'
        | 'created_at'
        | 'updated_at'
      >
    >;
  }> {
    const page = dto.page ?? 1;
    const limit = Math.min(dto.limit ?? 50, 100);

    // Server-derived scope (never client-supplied organization_id):
    //   staff  → tickets of their active support-team org(s), PLUS tickets
    //            where the actor is the customer (policy: customer-first) —
    //            requires support.ticket.read, resolved LIVE (revocation
    //            denies immediately, deny-audited);
    //   other  → ONLY opened_by / explicit CUSTOMER participant (a customer
    //            reads their OWN tickets by relationship — no permission
    //            needed, exactly like customer detail access).
    const staffOrgs = await this.policy.staffOrganizationIds(actor.user_id);
    if (staffOrgs.length > 0) {
      const mayRead = await this.policy.hasLivePermission(
        actor.user_id,
        'support.ticket.read',
        actor.permissions,
      );
      if (!mayRead) {
        await this.audit.log({
          entityType: 'support.ticket',
          entityId: actor.user_id,
          action: 'support.access_denied',
          userId: actor.user_id,
          result: 'denied',
          payload: { operation: 'list', reason: 'SUPPORT_PERMISSION_DENIED' },
        });
        throw new ForbiddenException({
          error_code: 'SUPPORT_PERMISSION_DENIED',
          message: 'You do not have access to the support inbox',
        });
      }
    }
    // OPS-082 — a doctor ALSO sees their own doctor_patient threads: the
    // CURRENT active doctor connection to the thread's patient (server-
    // derived, live-checked on every list). Support staff scope is UNCHANGED
    // — doctor_patient threads have organization_id NULL and no support
    // participant, so they structurally never appear in a staff inbox.
    const isDoctor = actor.role === UserRole.DOCTOR;
    // (status/type values go through bound parameters — no literals here)
    const DOCTOR_CONNECTION_EXISTS =
      "t.type = 'doctor_patient' AND EXISTS (" +
      'SELECT 1 FROM connections c ' +
      'JOIN user_profiles.patients p ON p.patient_id = c.target_person_id ' +
      'WHERE c.acceptor_account_id = :actor_id ' +
      'AND p.user_id = t.opened_by ' +
      'AND c.connection_type = :doctor_conn_type ' +
      'AND c.status = :doctor_conn_status ' +
      'AND c.revoked_at IS NULL ' +
      'AND (c.expires_at IS NULL OR c.expires_at > now()) ' +
      'AND user_profiles.provider_is_eligible(:actor_id, NULL))';
    const CUSTOMER_PARTICIPANT_EXISTS =
      'EXISTS (SELECT 1 FROM communication.conversation_participants cp ' +
      'WHERE cp.conversation_id = t.conversation_id AND cp.user_id = :actor_id ' +
      "AND cp.role = 'CUSTOMER')";
    const qb = this.tickets
      .createQueryBuilder('t')
      .select(TICKET_LIST_COLUMNS)
      .where('t.deleted_at IS NULL');
    if (staffOrgs.length > 0) {
      qb.andWhere(
        `(t.organization_id IN (:...staff_orgs) OR t.opened_by = :actor_id OR ${CUSTOMER_PARTICIPANT_EXISTS})`,
        { staff_orgs: staffOrgs, actor_id: actor.user_id },
      );
    } else if (isDoctor) {
      qb.andWhere(
        `(t.opened_by = :actor_id OR ${CUSTOMER_PARTICIPANT_EXISTS} OR ${DOCTOR_CONNECTION_EXISTS})`,
        {
          actor_id: actor.user_id,
          doctor_conn_type: 'doctor',
          doctor_conn_status: 'active',
        },
      );
    } else {
      qb.andWhere(
        `(t.opened_by = :actor_id OR ${CUSTOMER_PARTICIPANT_EXISTS})`,
        {
          actor_id: actor.user_id,
        },
      );
    }

    // Narrowing type filter (OPS-082) — the doctor workspace lists ONLY its
    // own thread type; the support inbox keeps listing support_ticket.
    if (dto.type) {
      qb.andWhere('t.type = :thread_type', { thread_type: dto.type });
    }

    // Client filters — narrowing ONLY.
    if (dto.status?.length) {
      qb.andWhere('t.status IN (:...status)', { status: dto.status });
    }
    if (dto.priority?.length) {
      qb.andWhere('t.priority IN (:...priority)', { priority: dto.priority });
    }
    if (dto.category) {
      qb.andWhere('t.category_id = :category', { category: dto.category });
    }
    if (dto.assignee === 'me') {
      qb.andWhere('t.assignee_id = :actor_id', { actor_id: actor.user_id });
    } else if (dto.assignee === 'none') {
      qb.andWhere('t.assignee_id IS NULL');
    } else if (dto.assignee) {
      qb.andWhere('t.assignee_id = :assignee', { assignee: dto.assignee });
    }
    if (dto.escalated !== undefined) {
      qb.andWhere('t.escalated = :escalated', { escalated: dto.escalated });
    }
    if (dto.updated_from) {
      qb.andWhere('t.updated_at >= :updated_from', {
        updated_from: dto.updated_from,
      });
    }
    if (dto.updated_to) {
      qb.andWhere('t.updated_at <= :updated_to', {
        updated_to: dto.updated_to,
      });
    }
    if (dto.q?.trim()) {
      // Bounded parameterized search (repo convention — admin-users /
      // OPS-031): wildcards escaped, ILIKE + ESCAPE, org-scoped rows only.
      // pg_trgm deliberately NOT added (evidence in scripts/ops-043-e2e.mjs
      // EXPLAIN section + OPS-043 report).
      const escaped = dto.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
      qb.andWhere(
        "(t.subject ILIKE :q ESCAPE '\\' OR EXISTS (" +
          'SELECT 1 FROM communication.chat_messages qm ' +
          'WHERE qm.conversation_id = t.conversation_id ' +
          'AND qm.deleted_at IS NULL ' +
          "AND qm.content ILIKE :q ESCAPE '\\'))",
        { q: `%${escaped}%` },
      );
    }
    if (dto.has_unread !== undefined) {
      // Real unread math on the participant read-marker (last_read_at,
      // OPS-040/046): another actor's message newer than MY last read.
      // No participant row ⇒ never read ⇒ any non-own message is unread.
      // Visibility-aware (OPS-046): INTERNAL notes count only for viewers
      // who can actually SEE them (active staff of the ticket's org) — a
      // customer's unread is computed over CUSTOMER + SYSTEM only, exactly
      // matching what their thread endpoint returns.
      const unreadExists =
        'EXISTS (SELECT 1 FROM communication.chat_messages um ' +
        'WHERE um.conversation_id = t.conversation_id ' +
        'AND um.deleted_at IS NULL ' +
        "AND um.visibility IN ('CUSTOMER', 'SYSTEM', 'INTERNAL') " +
        "AND (um.visibility <> 'INTERNAL' OR EXISTS (" +
        'SELECT 1 FROM organization.organization_member sm ' +
        'WHERE sm.user_id = :actor_id ' +
        'AND sm.organization_id = t.organization_id ' +
        'AND sm.status = :staff_status AND sm.ended_at IS NULL)) ' +
        'AND um.sender_id <> :actor_id ' +
        'AND um.sent_at > COALESCE((' +
        'SELECT up.last_read_at FROM communication.conversation_participants up ' +
        'WHERE up.conversation_id = t.conversation_id ' +
        'AND up.user_id = :actor_id), to_timestamp(0)))';
      qb.andWhere(dto.has_unread ? unreadExists : `NOT ${unreadExists}`, {
        actor_id: actor.user_id,
        staff_status: 'active',
      });
    }

    const sort = SORT_COLUMNS[dto.sort ?? 'updated_desc'];
    qb.orderBy(sort.col, sort.dir).addOrderBy('t.conversation_id', 'DESC');
    qb.take(limit).skip((page - 1) * limit);

    const [items, total] = await qb.getManyAndCount();
    return { total, page, limit, items };
  }

  async getTicketMessages(
    actor: AuthenticatedUser,
    ticketId: string,
    dto: { before_seq?: number; limit?: number },
  ): Promise<{
    items: ChatMessage[];
    next_before_seq: number | null;
    has_more: boolean;
  }> {
    const { decision } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'read',
    );
    const limit = Math.min(dto.limit ?? 50, 100);

    const qb = this.messages
      .createQueryBuilder('m')
      .select(MESSAGE_COLUMNS)
      .where('m.conversation_id = :id AND m.deleted_at IS NULL', {
        id: ticketId,
      })
      .andWhere('m.visibility IN (:...visibilities)', {
        visibilities: visibleVisibilities(decision.customerScope),
      });
    if (dto.before_seq !== undefined) {
      qb.andWhere('m.conversation_seq < :before_seq', {
        before_seq: dto.before_seq,
      });
    }
    qb.orderBy('m.conversation_seq', 'DESC', 'NULLS LAST')
      .addOrderBy('m.sent_at', 'DESC')
      .addOrderBy('m.message_id', 'DESC')
      .limit(limit + 1); // fetch one extra to compute has_more — still bounded

    const rows = await qb.getMany();
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const lastSeq = items[items.length - 1]?.conversation_seq ?? null;
    return {
      items,
      next_before_seq:
        lastSeq !== null && items.length > 0 ? Number(lastSeq) : null,
      has_more: hasMore,
    };
  }

  /**
   * Full detail: ticket + participants + bounded visible thread preview +
   * backend-calculated allowed_actions. Customer context (health) is NOT
   * part of this endpoint (OPS-045 owns it exclusively).
   */
  async getTicketDetail(actor: AuthenticatedUser, ticketId: string) {
    const { ticket, decision } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'read',
    );

    const [allowedActions, participants, preview] = await Promise.all([
      this.policy.allowedActions(actor, ticket),
      this.participants.find({
        where: { conversation_id: ticket.conversation_id },
        select: ['user_id', 'role', 'joined_at'],
        order: { joined_at: 'ASC' },
      }),
      this.ticketPreview(ticket.conversation_id, decision.customerScope),
    ]);

    return {
      conversation_id: ticket.conversation_id,
      subject: ticket.subject,
      status: ticket.status,
      priority: ticket.priority,
      category_id: ticket.category_id,
      // OPS-063 — originating screen hint (absent from list projection;
      // ADDITIVE on detail, both scopes may read it).
      context_page: ticket.context_page ?? null,
      assignee_id: ticket.assignee_id,
      escalated: ticket.escalated,
      // The written resolution summary is a staff workflow artifact —
      // ABSENT (not null) for customer viewers (privacy: forbidden fields
      // must be absent from the JSON, per the Phase-3 standing rule).
      ...(decision.customerScope
        ? {}
        : { resolution_summary: ticket.resolution_summary }),
      resolved_at: ticket.resolved_at,
      closed_at: ticket.closed_at,
      created_at: ticket.created_at,
      updated_at: ticket.updated_at,
      viewer: { scope: decision.customerScope ? 'customer' : 'staff' },
      allowed_actions: allowedActions,
      participants,
      messages_preview: preview,
    };
  }

  /** Bounded latest-visible-messages preview (same visibility rule as the thread endpoint). */
  private async ticketPreview(
    conversationId: string,
    customerScope: boolean,
  ): Promise<ChatMessage[]> {
    const rows = await this.messages
      .createQueryBuilder('m')
      .select(MESSAGE_COLUMNS)
      .where('m.conversation_id = :id AND m.deleted_at IS NULL', {
        id: conversationId,
      })
      .andWhere('m.visibility IN (:...visibilities)', {
        visibilities: visibleVisibilities(customerScope),
      })
      .orderBy('m.conversation_seq', 'DESC', 'NULLS LAST')
      .addOrderBy('m.sent_at', 'DESC')
      .addOrderBy('m.message_id', 'DESC')
      .limit(5)
      .getMany();
    return rows;
  }
}
