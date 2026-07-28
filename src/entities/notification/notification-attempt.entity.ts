import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';

@Entity('notification_attempts')
export class NotificationAttempt {
  @PrimaryGeneratedColumn('uuid')
  attempt_id: string;

  @Column()
  notification_id: string;

  @Column()
  provider: string;

  @Column()
  channel: string;

  @Column()
  status: 'SUCCESS' | 'FAILED';

  @Column({ type: 'text', nullable: true })
  error_message: string | null;

  @Column({ type: 'int' })
  latency_ms: number;

  @CreateDateColumn()
  created_at: Date;
}
