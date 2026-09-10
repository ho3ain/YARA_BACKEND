import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { ChatConversation } from './chat-conversation.entity';
import { User } from '../auth/user.entity';

/**
 * OPS-040 — participant role vocabulary. The existing PK (conversation_id,
 * user_id) means ONE row per participant per conversation → exactly ONE role
 * per participant (verified during preflight; no contradictory multi-role
 * uniqueness was introduced). A participant whose role changes gets the row
 * updated (audited in OPS-046 operations where applicable).
 */
export const PARTICIPANT_ROLES = ['CUSTOMER', 'AGENT', 'SUPERVISOR'] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

@Entity({ schema: 'communication', name: 'conversation_participants' })
@Check(
  'CHK_support_participant_role',
  `"role" IN ('CUSTOMER', 'AGENT', 'SUPERVISOR')`,
)
export class ConversationParticipant {
  @PrimaryColumn({ type: 'uuid', name: 'conversation_id' })
  conversation_id: string;

  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  user_id: string;

  /**
   * OPS-046 read state: per-participant last-read marker (real unread
   * counts are computed from this — never fabricated).
   */
  @Column({ type: 'timestamptz', nullable: true, name: 'last_read_at' })
  last_read_at: Date | null;

  @Column({
    type: 'varchar',
    length: 20,
    default: 'CUSTOMER',
    name: 'role',
  })
  role: ParticipantRole;

  @CreateDateColumn({ type: 'timestamptz', name: 'joined_at' })
  joined_at: Date;

  @ManyToOne(() => ChatConversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id' })
  conversation: ChatConversation;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
