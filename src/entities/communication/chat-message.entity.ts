import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { ChatConversation } from './chat-conversation.entity';
import { User } from '../auth/user.entity';

/**
 * OPS-040 — message visibility / authorship vocabulary.
 *
 * CUSTOMER → visible to the ticket customer and the support team.
 * INTERNAL → support-team-only note (never exposed to customers — the data
 *            access method itself filters, OPS-046).
 * SYSTEM   → server-written lifecycle messages; NEVER client-selectable.
 */
export const MESSAGE_VISIBILITIES = ['CUSTOMER', 'INTERNAL', 'SYSTEM'] as const;
export type MessageVisibility = (typeof MESSAGE_VISIBILITIES)[number];

/**
 * OPS-082 — `DOCTOR` joins the vocabulary: the doctor-patient thread's
 * doctor-side author is DOCTOR (server-derived from the actor's role —
 * never a client claim, and never AGENT: support staff have no doctor
 * authorship).
 */
export const MESSAGE_AUTHOR_ROLES = [
  'CUSTOMER',
  'AGENT',
  'SYSTEM',
  'DOCTOR',
] as const;
export type MessageAuthorRole = (typeof MESSAGE_AUTHOR_ROLES)[number];

@Entity({ schema: 'communication', name: 'chat_messages' })
@Index('IX_support_messages_conversation_sent', ['conversation_id', 'sent_at'])
/**
 * RELEASE-VERIFICATION DB-01.
 *
 * The two partial unique indexes `1792000000000-SupportFoundation` creates in
 * raw SQL, declared here so the CLI entity model matches the built schema.
 *
 *   UQ_support_message_dedupe — the OPS-047 idempotency guarantee.
 *     `SupportTicketMessagesService` resolves a retried Idempotency-Key by
 *     catching this exact constraint (23505) and returning the winner row.
 *     Without it a retried POST writes a second, duplicated message.
 *   UQ_support_message_seq — per-ticket monotonic ordering. Without it two
 *     concurrent replies can claim the same conversation_seq, corrupting the
 *     transcript order the panel and the patient app both render.
 *
 * Both were stored quoted by the migration, so the names are case-sensitive
 * and must be reproduced exactly.
 */
@Index('UQ_support_message_dedupe', ['conversation_id', 'dedupe_key'], {
  unique: true,
  where: `"dedupe_key" IS NOT NULL`,
})
@Index('UQ_support_message_seq', ['conversation_id', 'conversation_seq'], {
  unique: true,
  where: `"conversation_seq" IS NOT NULL`,
})
@Index(['sender_id'])
@Check(
  'CHK_support_message_visibility',
  `"visibility" IN ('CUSTOMER', 'INTERNAL', 'SYSTEM')`,
)
@Check(
  'CHK_support_message_author_role',
  `"author_role" IN ('CUSTOMER', 'AGENT', 'SYSTEM', 'DOCTOR')`,
)
export class ChatMessage {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  message_id: string;

  @Column({ type: 'uuid', name: 'conversation_id' })
  conversation_id: string;

  @Column({ type: 'uuid', name: 'sender_id' })
  sender_id: string;

  @Column({ type: 'text', name: 'content' })
  content: string;

  @Column({
    type: 'varchar',
    length: 50,
    default: 'text',
    name: 'message_type',
  })
  message_type: string;

  /**
   * Per-conversation monotonic sequence (OPS-046: assigned under a
   * conversation row lock; the UNIQUE index is the integrity backstop).
   */
  @Column({ type: 'bigint', nullable: true, name: 'conversation_seq' })
  conversation_seq: number | null;

  /** Retry-safety backstop (OPS-046): UNIQUE with conversation_id. */
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'dedupe_key' })
  dedupe_key: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    default: 'CUSTOMER',
    name: 'visibility',
  })
  visibility: MessageVisibility;

  @Column({
    type: 'varchar',
    length: 20,
    default: 'CUSTOMER',
    name: 'author_role',
  })
  author_role: MessageAuthorRole;

  @Column({ type: 'timestamptz', default: () => 'now()', name: 'sent_at' })
  sent_at: Date;

  @Column({ type: 'timestamptz', nullable: true, name: 'read_at' })
  read_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'edited_at' })
  edited_at: Date | null;

  /** Soft delete — messages are never physically removed. */
  @Column({ type: 'timestamptz', nullable: true, name: 'deleted_at' })
  deleted_at: Date | null;

  /** Attachment metadata ONLY (OPS-004 #8: uploads are OUT of V1 — the
   * column exists so the model does not need a later destructive change,
   * but no code path writes it in Phase 4). */
  @Column({ type: 'jsonb', nullable: true, name: 'attachment_meta' })
  attachment_meta: Record<string, unknown> | null;

  @ManyToOne(() => ChatConversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id' })
  conversation: ChatConversation;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sender_id' })
  sender: User;
}
