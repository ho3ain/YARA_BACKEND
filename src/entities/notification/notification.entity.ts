import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';

import { User } from '../auth/user.entity';
import { NotificationTemplate } from './notification-template.entity';

import { NotificationChannel } from '../../modules/notification/enums/notification-channel.enum';
import { NotificationStatus } from '../../modules/notification/enums/notification-status.enum';

export enum NotificationPriority {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  URGENT = 'URGENT',
}

export enum NotificationType {
  REMINDER = 'REMINDER',
  ESCALATION = 'ESCALATION',
  SYSTEM = 'SYSTEM',
  MARKETING = 'MARKETING',
}

@Entity({ schema: 'notification', name: 'notifications' })
@Index(['user_id'])
@Index(['status', 'created_at'])
@Index(['medication_plan_id'])
@Index(['patient_medication_id'])
@Index(['priority'])
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  notification_id: string;

  @Column({ type: 'uuid' })
  user_id: string;

  @Column({ type: 'uuid', nullable: true })
  template_id: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  custom_subject: string | null;

  @Column({ type: 'text', nullable: true })
  custom_body: string | null;

  @Column({
    type: 'enum',
    enum: NotificationChannel,
  })
  channel: NotificationChannel;

  @Column({
    type: 'enum',
    enum: NotificationStatus,
    default: NotificationStatus.PENDING,
  })
  status: NotificationStatus;

  @Column({
    type: 'enum',
    enum: NotificationPriority,
    default: NotificationPriority.MEDIUM,
  })
  priority: NotificationPriority;

  @Column({
    type: 'enum',
    enum: NotificationType,
    default: NotificationType.SYSTEM,
  })
  type: NotificationType;

  @Column({ type: 'jsonb', nullable: true })
  metadata: any | null;

  @Column({ type: 'timestamptz', nullable: true })
  sent_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  delivered_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  read_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  medication_plan_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  patient_medication_id: string | null;

  @Column({ default: 0 })
  retry_count: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @ManyToOne(() => NotificationTemplate, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'template_id' })
  template: NotificationTemplate | null;
}
