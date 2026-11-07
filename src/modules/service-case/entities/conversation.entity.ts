import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export const CASE_MESSAGE_TYPES = [
  'text',
  'system',
  'additional_information_request',
  'patient_reply',
  'final_answer',
  'referral',
] as const;
export type CaseMessageType = (typeof CASE_MESSAGE_TYPES)[number];

export const CASE_SENDER_ROLES = [
  'patient',
  'pharmacist',
  'admin',
  'system',
] as const;
export type CaseSenderRole = (typeof CASE_SENDER_ROLES)[number];

/**
 * A reusable conversation independent of the Case (one-to-one here, but a
 * separate entity with its own lifecycle). It is deliberately NOT the legacy
 * communication.chat_conversations table: that table is ticket-centric, has a
 * support-only status CHECK, an unfiltered support inbox and ticket-specific
 * access policies. Reusing it would expose health consultations to support
 * agents. Authorization, audit and notifications remain the platform systems.
 */
@Entity({ schema: 'service_case', name: 'conversations' })
@Index('UQ_conversations_case', ['case_id'], { unique: true })
@Check('CHK_conversations_last_seq', '"last_message_seq" >= 0')
export class CaseConversation {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  conversation_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'varchar', length: 30, default: 'open' })
  status: string;
  @Column({ type: 'int', default: 0, name: 'last_message_seq' })
  last_message_seq: number;
  @Column({ type: 'int', default: 0 })
  version: number;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'service_case', name: 'messages' })
@Index('IX_messages_conversation_seq', ['conversation_id', 'conversation_seq'])
@Index('UQ_messages_dedupe', ['conversation_id', 'dedupe_key'], {
  unique: true,
  where: '"dedupe_key" IS NOT NULL',
})
@Index('UQ_messages_seq', ['conversation_id', 'conversation_seq'], {
  unique: true,
})
@Check('CHK_messages_seq_positive', '"conversation_seq" > 0')
export class CaseMessage {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  message_id: string;
  @Column({ type: 'uuid', name: 'conversation_id' })
  conversation_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'sender_user_id' })
  sender_user_id: string;
  /** Server-derived role; a client can never claim to be a pharmacist. */
  @Column({ type: 'varchar', length: 20, name: 'sender_role' })
  sender_role: CaseSenderRole;
  @Column({ type: 'varchar', length: 40, name: 'message_type' })
  message_type: CaseMessageType;
  @Column({ type: 'text', name: 'content_encrypted' })
  content_encrypted: string;
  @Column({ type: 'int', name: 'conversation_seq' })
  conversation_seq: number;
  @Column({ type: 'varchar', length: 128, nullable: true, name: 'dedupe_key' })
  dedupe_key: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'read_at' })
  read_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'edited_at' })
  edited_at: Date | null;
  /** Messages are immutable: corrections are new audited rows, never edits. */
  @Column({ type: 'timestamptz', nullable: true, name: 'deleted_at' })
  deleted_at: Date | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
