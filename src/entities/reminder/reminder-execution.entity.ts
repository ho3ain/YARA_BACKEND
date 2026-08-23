import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Reminder } from './reminder.entity';
import { ReminderOccurrence } from './reminder-occurrence.entity';

/** Technical delivery-attempt states, separate from Patient action states. */
export enum ReminderExecutionStatus {
  PROCESSING = 'processing',
  SUCCESS = 'success',
  FAILED = 'failed',
  DEAD_LETTERED = 'dead_lettered',
}

@Entity({ schema: 'reminder', name: 'reminder_execution' })
@Index(['reminder_id'])
@Index(['occurrence_id'])
@Index(
  'UQ_reminder_execution_occurrence_attempt',
  ['occurrence_id', 'attempt_number'],
  { unique: true, where: '"occurrence_id" IS NOT NULL' },
)
export class ReminderExecution {
  @PrimaryGeneratedColumn('uuid')
  execution_id: string;

  @Column({ type: 'uuid' })
  reminder_id: string;

  @Column({ type: 'uuid', nullable: true })
  occurrence_id: string | null;

  @Column({ type: 'integer', default: 1 })
  attempt_number: number;

  @Column({ type: 'timestamptz' })
  triggered_at: Date;

  @Column({
    type: 'varchar',
    length: 30,
    default: ReminderExecutionStatus.PROCESSING,
  })
  status: ReminderExecutionStatus;

  @Column({ type: 'text', nullable: true })
  error_message: string | null;

  @CreateDateColumn()
  created_at: Date;

  @ManyToOne(() => Reminder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reminder_id' })
  reminder: Reminder;

  @ManyToOne(() => ReminderOccurrence, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'occurrence_id' })
  occurrence: ReminderOccurrence | null;
}
