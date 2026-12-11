import {
  Entity,
  PrimaryColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { Notification } from './notification.entity';

export enum AiVoiceCallStatus {
  QUEUED = 'queued',
  INITIATED = 'initiated',
  RINGING = 'ringing',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  BUSY = 'busy',
  NO_ANSWER = 'no_answer',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
}

/**
 * AI Voice Call Log Entity — stores metadata, transcripts, and telemetry
 * for automated AI voice calls dispatched to companions and patients
 * for treatment adherence escalations and critical care alerts.
 */
@Entity({ schema: 'notification', name: 'ai_voice_call_logs' })
@Index(['user_id'])
@Index(['patient_id'])
@Index(['notification_id'])
@Index(['call_status', 'created_at'])
export class AiVoiceCallLog {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  id: string;

  @Column({ type: 'uuid', name: 'notification_id', nullable: true })
  notification_id: string | null;

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @Column({ type: 'uuid', name: 'patient_id', nullable: true })
  patient_id: string | null;

  @Column({ type: 'varchar', length: 30 })
  phone_number: string;

  @Column({
    type: 'enum',
    enum: AiVoiceCallStatus,
    default: AiVoiceCallStatus.QUEUED,
  })
  call_status: AiVoiceCallStatus;

  @Column({ type: 'varchar', length: 120, nullable: true })
  call_sid: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  prompt_template: string | null;

  @Column({ type: 'jsonb', nullable: true })
  dialogue_context: Record<string, unknown> | null;

  @Column({ type: 'int', default: 0 })
  call_duration_seconds: number;

  @Column({ type: 'text', nullable: true })
  recording_url: string | null;

  @Column({ type: 'text', nullable: true })
  transcript: string | null;

  @Column({ type: 'text', nullable: true })
  analysis_summary: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  patient_escalation_reason: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // Relations
  @ManyToOne(() => Notification, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'notification_id' })
  notification: Notification | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;
}
