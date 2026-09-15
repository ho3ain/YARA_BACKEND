import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * OPS-040 — Support ticket lifecycle constants (locked vocabulary).
 * The constants live on the entity (source of truth for the state machine,
 * same convention as PRESCRIPTION_TRANSITIONS / PRE-004).
 *
 * Reopen is EXPLICITLY modeled: only RESOLVED/CLOSED may transition to OPEN
 * (window + permission enforced by TicketStateMachineService in OPS-042).
 */
export const SUPPORT_TICKET_STATUSES = [
  'NEW',
  'OPEN',
  'IN_PROGRESS',
  'WAITING_USER',
  'RESOLVED',
  'CLOSED',
] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

/** Statuses that still count as "an open case" (OPS-004 decision #2). */
export const SUPPORT_ACTIVE_STATUSES = [
  'NEW',
  'OPEN',
  'IN_PROGRESS',
  'WAITING_USER',
] as const;

/** OPS-063 — the locked set of mobile screens a ticket can originate from. */
export const SUPPORT_TICKET_CONTEXT_PAGES = [
  'today',
  'treatment',
  'settings',
  'export',
  'reminder',
  'content',
] as const;
export type SupportTicketContextPage =
  (typeof SUPPORT_TICKET_CONTEXT_PAGES)[number];

export const SUPPORT_TICKET_PRIORITIES = [
  'LOW',
  'NORMAL',
  'HIGH',
  'URGENT',
] as const;
export type SupportTicketPriority = (typeof SUPPORT_TICKET_PRIORITIES)[number];

export const SUPPORT_TICKET_TRANSITIONS: Record<
  SupportTicketStatus,
  readonly SupportTicketStatus[]
> = {
  NEW: ['OPEN', 'IN_PROGRESS', 'WAITING_USER'],
  OPEN: ['IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['OPEN', 'WAITING_USER', 'RESOLVED', 'CLOSED'],
  WAITING_USER: ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'],
  RESOLVED: ['CLOSED', 'OPEN'], // OPEN = explicit reopen
  CLOSED: ['OPEN'], // explicit reopen (7-day window, service-enforced)
};

/** Only these statuses may reopen into OPEN. */
export const SUPPORT_REOPEN_SOURCES = ['RESOLVED', 'CLOSED'] as const;

/**
 * Conversation type vocabulary. OPS-004 #1 made the model ticket-centric;
 * OPS-082 adds `doctor_patient` — the SAME conversation/message rows now
 * also carry the doctor↔patient care thread (NO parallel table, NO doctor_*
 * model). The value is CHECK-constrained (migration
 * DoctorConversationFoundation1793000000001 keeps the DB in lockstep).
 */
export const CONVERSATION_TYPES = ['support_ticket', 'doctor_patient'] as const;
export type ConversationType = (typeof CONVERSATION_TYPES)[number];

@Entity({ schema: 'communication', name: 'chat_conversations' })
@Index(['type'])
@Index('IX_support_conversations_status_updated', ['status', 'updated_at'])
@Index('IX_support_conversations_assignee_status', ['assignee_id', 'status'])
@Index('IX_support_conversations_org_status', ['organization_id', 'status'])
/**
 * RELEASE-VERIFICATION DB-01.
 *
 * Declares the partial unique index that `1792000000000-SupportFoundation`
 * creates in raw SQL, so the CLI entity model (`src/data-source.ts`) matches
 * the schema the migrations actually build.
 *
 * Business rule: a customer may have AT MOST ONE live support ticket per
 * category. `SupportTicketMutationsService` catches the resulting 23505
 * (`isPgUniqueViolation(error, 'UQ_support_one_open_case')`) and turns it into
 * the documented 409 — so if the index disappears the API stops returning 409
 * and silently starts creating duplicate open tickets instead of failing
 * loudly. The name and the predicate must match the migration exactly:
 * PostgreSQL stored it quoted, therefore case-sensitively.
 */
@Index('UQ_support_one_open_case', ['opened_by', 'category_id'], {
  unique: true,
  where: `"status" IN ('NEW', 'OPEN', 'IN_PROGRESS', 'WAITING_USER') AND "deleted_at" IS NULL`,
})
@Check(
  'CHK_support_conversation_type',
  `"type" IN ('support_ticket', 'doctor_patient')`,
)
@Check(
  'CHK_support_ticket_status',
  `"status" IN ('NEW', 'OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED')`,
)
@Check(
  'CHK_support_ticket_priority',
  `"priority" IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')`,
)
export class ChatConversation {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  conversation_id: string;

  @Column({ type: 'varchar', length: 50, default: 'support_ticket' })
  type: ConversationType;

  /** Ticket subject (max 200). */
  @Column({ type: 'varchar', length: 200, nullable: true, name: 'subject' })
  subject: string | null;

  @Column({
    type: 'varchar',
    length: 30,
    default: 'NEW',
    name: 'status',
  })
  status: SupportTicketStatus;

  @Column({
    type: 'varchar',
    length: 30,
    default: 'NORMAL',
    name: 'priority',
  })
  priority: SupportTicketPriority;

  @Column({ type: 'uuid', nullable: true, name: 'category_id' })
  category_id: string | null;

  /** The support organization that owns/handles this ticket (server-derived). */
  @Column({ type: 'uuid', nullable: true, name: 'organization_id' })
  organization_id: string | null;

  /** The customer who opened the ticket (server-derived from the actor). */
  @Column({ type: 'uuid', nullable: true, name: 'opened_by' })
  opened_by: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'assignee_id' })
  assignee_id: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'first_response_at' })
  first_response_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'resolved_at' })
  resolved_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'closed_at' })
  closed_at: Date | null;

  /** Written summary REQUIRED to resolve (OPS-042). */
  /** OPS-063 — originating mobile screen (client hint; optional, never authz). */
  @Column({ type: 'varchar', length: 20, nullable: true, name: 'context_page' })
  context_page: string | null;

  @Column({
    type: 'varchar',
    length: 2000,
    nullable: true,
    name: 'resolution_summary',
  })
  resolution_summary: string | null;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @Column({ type: 'boolean', default: false, name: 'escalated' })
  escalated: boolean;

  /** Soft delete (never physical); anonymization per OPS-004 #15. */
  @Column({ type: 'timestamptz', nullable: true, name: 'deleted_at' })
  deleted_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}
