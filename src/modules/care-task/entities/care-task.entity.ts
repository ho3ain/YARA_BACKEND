import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  JoinColumn,
  ManyToOne,
} from 'typeorm';
import { User } from '../../../entities/auth/user.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';

export enum CareTaskStatus {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}

export enum CareTaskPriority {
  LOW = 'low',
  NORMAL = 'normal',
  HIGH = 'high',
  URGENT = 'urgent',
}

export enum CareTaskType {
  MEASUREMENT = 'measurement',
  MEDICATION = 'medication',
  ACTIVITY = 'activity',
  SYMPTOM = 'symptom',
  APPOINTMENT = 'appointment',
  GENERAL = 'general',
}

export enum CareTaskConfirmationStatus {
  NONE = 'none',
  REQUESTED = 'requested',
  CONFIRMED = 'confirmed',
  REJECTED = 'rejected',
}

/**
 * CareTask — a caregiving action assigned to (or by) a caregiver for a
 * patient. Independent of Reminder Occurrence: a task MAY link to an
 * occurrence but is not required to.
 *
 * Actor/Subject:
 *   patient_id        = Subject (the patient the task is about)
 *   created_by_user_id = Actor who created the task
 *   assigned_to_user_id = Caregiver responsible for executing
 *   completed_by_user_id = Actor who marked completion
 */
@Entity({ name: 'care_tasks' })
export class CareTask {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  @Index()
  patient_id: string;

  @Column({ type: 'uuid', name: 'created_by_user_id' })
  @Index()
  created_by_user_id: string;

  @Column({ type: 'uuid', name: 'assigned_to_user_id' })
  @Index()
  assigned_to_user_id: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({
    type: 'enum',
    enum: CareTaskType,
    enumName: 'care_task_type',
    default: CareTaskType.GENERAL,
    name: 'task_type',
  })
  task_type: CareTaskType;

  @Column({
    type: 'enum',
    enum: CareTaskStatus,
    enumName: 'care_task_status',
    default: CareTaskStatus.PENDING,
    name: 'status',
  })
  @Index()
  status: CareTaskStatus;

  @Column({
    type: 'enum',
    enum: CareTaskPriority,
    enumName: 'care_task_priority',
    default: CareTaskPriority.NORMAL,
    name: 'priority',
  })
  priority: CareTaskPriority;

  @Column({ type: 'timestamptz', name: 'due_at', nullable: true })
  @Index()
  due_at: Date | null;

  @Column({ type: 'timestamptz', name: 'completed_at', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'uuid', name: 'completed_by_user_id', nullable: true })
  completed_by_user_id: string | null;

  @Column({ type: 'uuid', name: 'related_treatment_id', nullable: true })
  related_treatment_id: string | null;

  @Column({ type: 'uuid', name: 'related_occurrence_id', nullable: true })
  @Index()
  related_occurrence_id: string | null;

  @Column({
    type: 'boolean',
    name: 'patient_confirmation_required',
    default: false,
  })
  patient_confirmation_required: boolean;

  @Column({
    type: 'enum',
    enum: CareTaskConfirmationStatus,
    enumName: 'care_task_confirmation_status',
    default: CareTaskConfirmationStatus.NONE,
    name: 'patient_confirmation_status',
  })
  patient_confirmation_status: CareTaskConfirmationStatus;

  @CreateDateColumn({ name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'created_by_user_id' })
  created_by: User;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'assigned_to_user_id' })
  assigned_to: User;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'completed_by_user_id' })
  completed_by: User | null;
}
