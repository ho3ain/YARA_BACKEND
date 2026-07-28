import {
  Entity,
  PrimaryColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { ChatConversation } from './chat-conversation.entity';
import { User } from '../auth/user.entity';

@Entity({ schema: 'communication', name: 'chat_messages' })
@Index(['conversation_id'])
@Index(['sender_id'])
@Index(['sent_at'])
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

  @Column({ type: 'timestamptz', default: () => 'now()', name: 'sent_at' })
  sent_at: Date;

  @Column({ type: 'timestamptz', nullable: true, name: 'read_at' })
  read_at: Date | null;

  @ManyToOne(() => ChatConversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id' })
  conversation: ChatConversation;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sender_id' })
  sender: User;
}
