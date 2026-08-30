import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { ReminderScheduleConfig } from '../../modules/reminder-core/contracts/reminder-schedule.contract';
import { ReminderStatus } from '../../modules/reminder-core/enums/reminder-status.enum';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';

/** Canonical reusable schedule definition; occurrence state is stored separately. */
@Entity({ schema: 'reminder', name: 'reminder' })
@Index(['next_trigger_at'])
@Index(['patient_id', 'status'])
@Index(['entity_type', 'entity_id'])
// PH1-CONC-003: Prevent duplicate ACTIVE Reminders for the same
// (entity_type, entity_id) pair. This is the database-level guard
// against the read-then-write race in ReminderSyncService and the
// canonical safety net for routine/symptom/activity/etc. scheduling.
// Only applies to active rows; cancelled/expired reminders can be
// recreated.
@Index('UQ_reminder_active_entity', ['entity_type', 'entity_id'], {
  unique: true,
  // NOTE: ReminderStatus.ACTIVE is the lowercase string 'active'; the
  // predicate must match the stored value or the unique guard is inactive.
  where: '"status" = \'active\'',
})
export class Reminder {
  @PrimaryGeneratedColumn('uuid')
  reminder_id: string;

  /** Canonical Health Subject. Nullable only for legacy backfill compatibility. */
  @Column({ type: 'uuid', nullable: true })
  patient_id: string | null;

  /** Actor who created the schedule; null is allowed for system-created reminders. */
  @Column({ type: 'uuid', nullable: true })
  created_by_user_id: string | null;

  /** @deprecated Ambiguous legacy owner field retained for backfill only. */
  @Column({ type: 'uuid', nullable: true })
  user_id: string | null;

  @Column({ type: 'varchar', length: 50 })
  entity_type: string;

  @Column({ type: 'uuid' })
  entity_id: string;

  @Column({ type: 'jsonb' })
  schedule_config: ReminderScheduleConfig;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown> | null;

  @Column({ type: 'timestamptz', nullable: true })
  next_trigger_at: Date | null;

  /** @deprecated Mirror of lifecycle status kept for legacy consumers. */
  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Column({ type: 'varchar', length: 30, default: ReminderStatus.ACTIVE })
  status: ReminderStatus;

  @Column({ type: 'varchar', length: 50, default: 'UTC' })
  timezone: string;

  @Column({ type: 'timestamptz', nullable: true })
  last_triggered_at: Date | null;

  @Column({ type: 'int', default: 0 })
  execution_count: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @ManyToOne(() => Patient, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_user_id' })
  created_by: User | null;
}
