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
import { ReminderOccurrenceStatus } from '../../modules/reminder-core/enums/reminder-occurrence-status.enum';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { Reminder } from './reminder.entity';

@Entity({ schema: 'reminder', name: 'reminder_occurrences' })
// Partial: cancelled rows must NOT block regeneration of the same
// (reminder_id, due_at) slot after a schedule resync (cancelFuture then
// generateRange). Active/lifecycle rows remain unique for idempotency.
@Index('UQ_reminder_occurrence_due', ['reminder_id', 'due_at'], {
  unique: true,
  where: "status <> 'cancelled'",
})
@Index(['patient_id', 'due_at'])
@Index(['status', 'due_at'])
@Index(['claim_token'])
export class ReminderOccurrence {
  @PrimaryGeneratedColumn('uuid')
  occurrence_id: string;

  @Column({ type: 'uuid' })
  reminder_id: string;

  @Column({ type: 'uuid' })
  patient_id: string;

  @Column({ type: 'timestamptz' })
  due_at: Date;

  @Column({
    type: 'varchar',
    length: 30,
    default: ReminderOccurrenceStatus.DUE,
  })
  status: ReminderOccurrenceStatus;

  @Column({ type: 'timestamptz', nullable: true })
  actioned_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  actioned_by_user_id: string | null;

  @Column({ type: 'text', nullable: true })
  action_reason: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  override_time: Date | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  override_dose: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  note: string | null;

  @Column({ type: 'uuid', nullable: true })
  claim_token: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  claimed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  dispatched_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  delivery_failed_at: Date | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @ManyToOne(() => Reminder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reminder_id' })
  reminder: Reminder;

  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'actioned_by_user_id' })
  actioned_by: User | null;
}
