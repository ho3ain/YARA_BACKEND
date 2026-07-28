import {
  Entity,
  PrimaryColumn,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';
import { ChatConversation } from './chat-conversation.entity';
import { User } from '../auth/user.entity';

@Entity({ schema: 'communication', name: 'conversation_participants' })
export class ConversationParticipant {
  @PrimaryColumn({ type: 'uuid', name: 'conversation_id' })
  conversation_id: string;

  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'joined_at' })
  joined_at: Date;

  @ManyToOne(() => ChatConversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id' })
  conversation: ChatConversation;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
