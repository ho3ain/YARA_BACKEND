import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity({ schema: 'communication', name: 'chat_conversations' })
@Index(['type'])
export class ChatConversation {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  conversation_id: string;

  @Column({ type: 'varchar', length: 50, name: 'type' })
  type: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}
