import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Unique,
  ManyToOne,
  JoinColumn,
} from 'typeorm';

import { Routine } from './routine.entity';
import { Patient } from '../user-profiles/patient.entity';
import { User } from '../auth/user.entity';

/**
 * RoutineTask (ROU-002, ROU-003).
 *
 * A RoutineTask is a generated occurrence for a RoutineItem at a
 * specific moment in the Patient's timezone. It is the operational
 * truth for "this item was supposed to happen at this time".
 *
 * ROU-003: One occurrence per (routine_id, item_id, scheduled_at).
 * The unique index prevents duplicate task generation under
 * concurrent scheduling.
 *
 * ROU-002: FK to User (Actor) and Patient (Subject) is required so
 * the task is owned and discoverable without traversing the parent
 * Routine.
 */
@Entity({
  schema: 'routine',
  name: 'tasks',
})
@Unique('UQ_routine_task_occurrence', [
  'routine_id',
  'item_id',
  'scheduled_at',
])
@Index(['routine_id', 'scheduled_at'])
@Index(['patient_id', 'status'])
@Index(['item_id', 'status'])
@Index(['status', 'scheduled_at'])
export class RoutineTask {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'routine_id' })
  routine_id: string;

  @Column({ type: 'uuid', name: 'block_id' })
  block_id: string;

  @Column({ type: 'uuid', name: 'item_id' })
  item_id: string;

  /** Canonical Actor. */
  @Column({ type: 'uuid', name: 'owner_user_id' })
  owner_user_id: string;

  /** Canonical Patient Subject. */
  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({
    type: 'timestamptz',
    name: 'scheduled_at',
  })
  scheduled_at: Date;

  @Column({
    type: 'varchar',
    length: 20,
    default: 'pending',
  })
  status: 'pending' | 'completed' | 'missed' | 'skipped';

  @Column({
    type: 'timestamptz',
    nullable: true,
    name: 'completed_at',
  })
  completed_at: Date | null;

  /**
   * User who completed the task. Required when status transitions
   * to `completed`. Optional otherwise.
   */
  @Column({ type: 'uuid', nullable: true, name: 'completed_by_user_id' })
  completed_by_user_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // ----------------------
  // Relations
  // ----------------------

  @ManyToOne(() => Routine, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'routine_id' })
  routine: Routine;

  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => User, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'completed_by_user_id' })
  completed_by: User | null;
}
