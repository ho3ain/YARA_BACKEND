import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  OneToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Unique,
  Check,
} from 'typeorm';
import { Notification } from './notification.entity';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { Reminder } from '../reminder/reminder.entity';
import { ReminderOccurrence } from '../reminder/reminder-occurrence.entity';

/**
 * Canonical Notification Attempt (NOT-003).
 *
 * A NotificationAttempt represents a single execution attempt of a
 * Notification via a Provider. It is the durable record of "we tried
 * to send this notification at this time via this provider with this
 * outcome". Attempts are NEVER deleted on cascade: history is
 * required for audit, retry, and provider debugging.
 *
 * Status values map to the canonical Notification lifecycle:
 *
 *   CLAIMED              → worker atomically claimed the attempt
 *   PROCESSING           → provider call in flight
 *   PROVIDER_ACCEPTED    → provider returned ACCEPTED (queued by provider)
 *   DELIVERED            → provider confirms recipient delivery (webhook/callback)
 *   REJECTED             → provider refused the request (bad request, etc.)
 *   FAILED               → provider call errored or timed out
 *   DEAD_LETTERED        → retries exhausted
 *
 * The status PROVIDER_ACCEPTED is NOT equivalent to DELIVERED.
 * Many providers (e.g. SMTP relays, push gateways) only confirm
 * acceptance; delivery is verified asynchronously via webhooks.
 */
export type NotificationAttemptStatus =
  | 'CLAIMED'
  | 'PROCESSING'
  | 'PROVIDER_ACCEPTED'
  | 'DELIVERED'
  | 'REJECTED'
  | 'FAILED'
  | 'DEAD_LETTERED';

@Entity({ schema: 'notification', name: 'notification_attempts' })
@Index(['notification_id'])
@Index(['status', 'created_at'])
@Index(['provider'])
@Index(['channel'])
@Index(['patient_id'])
@Index(['reminder_id'])
@Index(['reminder_occurrence_id'])
@Index(['claim_token'])
@Index(['claimed_at'])
@Unique('UQ_notification_attempt_idempotency_key', ['idempotency_key'])
@Check(
  'CHK_notification_attempt_status',
  `"status" IN ('CLAIMED','PROCESSING','PROVIDER_ACCEPTED','DELIVERED','REJECTED','FAILED','DEAD_LETTERED')`,
)
@Check('CHK_notification_attempt_attempt_positive', '"attempt_number" >= 1')
@Check('CHK_notification_attempt_latency_nonneg', '"latency_ms" >= 0')
export class NotificationAttempt {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  attempt_id: string;

  @Column({ type: 'uuid', name: 'notification_id' })
  notification_id: string;

  @Column({ type: 'int', default: 1, name: 'attempt_number' })
  attempt_number: number;

  /** Channel that was used for this attempt. */
  @Column({ type: 'varchar', length: 32 })
  channel: string;

  /** Provider adapter name (e.g. 'EMAIL_SES', 'PUSH_FIREBASE', 'SMS_TWILIO'). */
  @Column({ type: 'varchar', length: 64 })
  provider: string;

  @Column({ type: 'varchar', length: 32, name: 'status' })
  status: NotificationAttemptStatus;

  /**
   * Atomic claim token (NOT-005). A worker holding this token is the
   * only one allowed to transition the attempt to PROCESSING. The
   * claim is invalidated when status changes to a non-claim state.
   */
  @Column({ type: 'uuid', nullable: true, name: 'claim_token' })
  claim_token: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'claimed_at' })
  claimed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'claim_expires_at' })
  claim_expires_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  started_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finished_at: Date | null;

  @Column({ type: 'int', default: 0, name: 'latency_ms' })
  latency_ms: number;

  @Column({ type: 'text', nullable: true, name: 'error_message' })
  error_message: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true, name: 'error_code' })
  error_code: string | null;

  /**
   * Idempotency key for retry/duplicate suppression.
   * The unique index on this column ensures the same key cannot be
   * inserted twice across workers.
   */
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'idempotency_key',
  })
  idempotency_key: string | null;

  /**
   * Provider response metadata (message ID, request ID, etc.).
   * Secrets must never be stored here.
   */
  @Column({ type: 'jsonb', nullable: true, name: 'provider_response' })
  provider_response: Record<string, unknown> | null;

  // ----------------------
  // Denormalized owner fields (NOT-004) for fast filtering.
  // ----------------------

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @Column({ type: 'uuid', nullable: true, name: 'patient_id' })
  patient_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'reminder_id' })
  reminder_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'reminder_occurrence_id' })
  reminder_occurrence_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // ----------------------
  // Relations
  // ----------------------

  @ManyToOne(() => Notification, (notification) => notification.attempts, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'notification_id' })
  notification: Notification;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;

  @ManyToOne(() => Reminder, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'reminder_id' })
  reminder: Reminder | null;

  @ManyToOne(() => ReminderOccurrence, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'reminder_occurrence_id' })
  reminder_occurrence: ReminderOccurrence | null;
}
