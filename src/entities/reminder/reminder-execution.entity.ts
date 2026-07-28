// src/entities/reminder/reminder-execution.entity.ts
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export enum ReminderExecutionStatus {
  PROCESSING = 'processing',
  SUCCESS = 'success',
  FAILED = 'failed',
  DEAD_LETTERED = 'dead_lettered',
}

@Entity({ schema: 'reminder', name: 'reminder_execution' })
@Index(['reminder_id'])
export class ReminderExecution {
  @PrimaryGeneratedColumn('uuid')
  execution_id: string;

  @Column({ type: 'uuid' })
  reminder_id: string;

  @Column({ type: 'timestamptz' })
  triggered_at: Date;

  // Use the enum for the status column, and specify enum: ReminderExecutionStatus for TypeORM
  @Column({
    type: 'varchar',
    length: 30,
    default: ReminderExecutionStatus.PROCESSING,
    enum: ReminderExecutionStatus, // This tells TypeORM to use the enum values
    // Make sure the database column type supports string enums (e.g., VARCHAR)
  })
  status: ReminderExecutionStatus; // Use the enum type

  @Column({ type: 'text', nullable: true })
  error_message?: string;

  @CreateDateColumn()
  created_at: Date;
}
