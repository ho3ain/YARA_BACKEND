import {
  Entity,
  PrimaryColumn,
  Column,
  Index,
  ManyToOne,
  OneToMany,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Check,
} from 'typeorm';

import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { NotificationTemplate } from './notification-template.entity';
import { NotificationAttempt } from './notification-attempt.entity';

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
  /** OPS-044 — support lifecycle notifications (in_app only; no fake providers). */
  SUPPORT = 'SUPPORT',
}

/**
 * Canonical Notification entity (NOT-003, NOT-004).
 *
 * Notification is a downstream consumer of Reminder Core, Medication,
 * Symptom, Activity, and other domains. It references those domains
 * via explicit optional FK columns (no polymorphism).
 *
 * Ownership:
 *   - `user_id` (Actor): the recipient's User record.
 *   - `patient_id` (Subject): the Patient whose health event triggered
 *     this notification. Required for clinical notifications, optional
 *     for system/marketing notifications.
 *
 * The `user_id` and `patient_id` are NOT enforced equal: a Caregiver may
 * receive a notification about a Patient they have access to.
 *
 * Reminder/Medication references:
 *   - `reminder_id`         → reminder that triggered the notification
 *   - `reminder_occurrence_id` → the specific occurrence
 *   - `medication_plan_id`  → optional medication context
 *   - `patient_medication_id` → optional medication instance
 */
@Entity({ schema: 'notification', name: 'notifications' })
@Index(['user_id'])
@Index(['patient_id'])
@Index(['status', 'created_at'])
@Index(['reminder_id'])
@Index(['reminder_occurrence_id'])
@Index(['medication_plan_id'])
@Index(['patient_medication_id'])
@Index(['priority'])
@Index(['channel', 'status'])
/**
 * RELEASE-VERIFICATION DB-01.
 *
 * Declares the partial unique index `1792000000004-SupportNotificationConstraints`
 * creates in raw SQL. It is what makes notification creation at-most-once for
 * a given idempotency key: a NULL key opts out (hence the partial predicate),
 * a non-NULL key can only ever produce one row. Without the declaration the
 * CLI entity model proposes dropping it and duplicate notification dispatch
 * becomes possible on retry.
 */
@Index('UQ_notification_idempotency_key', ['idempotency_key'], {
  unique: true,
  where: `"idempotency_key" IS NOT NULL`,
})
@Check(
  'CHK_notification_patient_or_system',
  '"patient_id" IS NOT NULL OR "type" IN (\'SYSTEM\', \'MARKETING\')',
)
export class Notification {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  notification_id: string;

  /** Actor (recipient User). */
  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  /** Subject (Patient). Required for clinical notifications. */
  @Column({ type: 'uuid', nullable: true, name: 'patient_id' })
  patient_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'template_id' })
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
  metadata: Record<string, unknown> | null;

  @Column({ type: 'timestamptz', nullable: true })
  sent_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  delivered_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  read_at: Date | null;

  /** Reminder (NOT-004): canonical Reminder that produced this notification. */
  @Column({ type: 'uuid', nullable: true, name: 'reminder_id' })
  reminder_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'reminder_occurrence_id' })
  reminder_occurrence_id: string | null;

  /** Medication context (NOT-004). */
  @Column({ type: 'uuid', nullable: true, name: 'medication_plan_id' })
  medication_plan_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'patient_medication_id' })
  patient_medication_id: string | null;

  /** Symptom/Mood context. */
  @Column({ type: 'uuid', nullable: true, name: 'symptom_plan_id' })
  symptom_plan_id: string | null;

  /** Activity context. */
  @Column({ type: 'uuid', nullable: true, name: 'activity_plan_id' })
  activity_plan_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'measurement_plan_id' })
  measurement_plan_id: string | null;

  @Column({ type: 'int', default: 0 })
  retry_count: number;

  /**
   * Idempotency key. A null value disables idempotency for this row.
   * Set by callers when the producer wants exactly-once semantics
   * (e.g. reminder-triggered dispatch). A unique index on this column
   * (when present) enforces at-most-once creation.
   */
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'idempotency_key',
  })
  idempotency_key: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // ----------------------
  // Relations
  // ----------------------

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;

  @ManyToOne(() => NotificationTemplate, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'template_id' })
  template: NotificationTemplate | null;

  @OneToMany(() => NotificationAttempt, (attempt) => attempt.notification)
  attempts: NotificationAttempt[];
}
