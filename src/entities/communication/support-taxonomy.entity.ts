import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { ChatConversation } from './chat-conversation.entity';
import { User } from '../auth/user.entity';

/**
 * OPS-040 — support ticket categories (roadmap-prescribed support table,
 * communication schema). Tree via nullable self-reference; no content-domain
 * semantics are copied (this is NOT the content taxonomy).
 */
@Entity({ schema: 'communication', name: 'support_categories' })
@Index('IX_support_categories_parent', ['parent_id'])
@Check('CHK_support_category_slug_nonempty', `LENGTH("slug") > 0`)
@Check('CHK_support_category_name_nonempty', `LENGTH("name_fa") > 0`)
export class SupportCategory {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ type: 'varchar', length: 80, unique: true })
  slug: string;

  @Column({ type: 'varchar', length: 200, name: 'name_fa' })
  name_fa: string;

  @Column({ type: 'uuid', nullable: true, name: 'parent_id' })
  parent_id: string | null;

  @Column({ type: 'boolean', default: true, name: 'enabled' })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => SupportCategory, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'parent_id' })
  parent: SupportCategory | null;
}

/**
 * OPS-040 — append-only ticket domain history. This is DOMAIN history, NOT a
 * replacement for AuditService (the global security/compliance audit stays
 * exactly where it is).
 */
@Entity({ schema: 'communication', name: 'support_ticket_events' })
@Index('IX_support_ticket_events_ticket', ['ticket_id', 'created_at'])
export class SupportTicketEvent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ type: 'uuid', name: 'ticket_id' })
  ticket_id: string;

  @Column({ type: 'uuid', name: 'actor_id' })
  actor_id: string;

  @Column({ type: 'varchar', length: 80 })
  action: string;

  /** Before/after snapshots (bounded, masked by the writer). */
  @Column({ type: 'jsonb', nullable: true })
  before: Record<string, unknown> | null;

  @Column({ type: 'jsonb', nullable: true })
  after: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => ChatConversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ticket_id' })
  ticket: ChatConversation;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'actor_id' })
  actor: User;
}
