import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  OneToMany,
  ManyToOne,
  JoinColumn,
} from 'typeorm';

import { RoutineBlock } from './routine-block.entity';
import { RoutineStatus } from '../../modules/routine/enums/routine-status.enum';
import { Patient } from '../user-profiles/patient.entity';
import { User } from '../auth/user.entity';

/**
 * Routine entity (ROU-001).
 *
 * Owner/Recipient separation (canonical):
 *   - `owner_user_id` → User (Actor): the user who created/owns the routine.
 *   - `patient_id` → Patient (Subject): the patient whose routine this is.
 *
 * Legacy columns preserved for backfill:
 *   - `recipient_id` → raw UUID. Use `patient_id` instead.
 *
 * If owner_user_id is the same as patient.user_id, the routine is
 * for the actor's Self patient. Otherwise, the actor must have a
 * `PatientCaregiver` relationship and the required permission
 * (route through `PatientAccessService`).
 */
@Entity({ schema: 'routine', name: 'routines' })
@Index(['owner_user_id'])
@Index(['patient_id'])
@Index(['patient_id', 'status'])
@Index(['status'])
export class Routine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Canonical Actor. */
  @Column({ type: 'uuid', name: 'owner_user_id' })
  owner_user_id: string;

  /**
   * Canonical Patient Subject.
   * Required. Routine is always for a specific patient.
   */
  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  /**
   * @deprecated ROU-001. Use `patient_id`.
   * Retained for backfill. Should not be written by new code.
   */
  @Column({ type: 'uuid', nullable: true })
  recipient_id: string | null;

  @Column({ type: 'varchar', length: 150 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({
    type: 'enum',
    enum: RoutineStatus,
    default: RoutineStatus.DRAFT,
  })
  status: RoutineStatus;

  @Column({ type: 'timestamptz', nullable: true })
  start_date: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  end_date: Date | null;

  @Column({ type: 'varchar', length: 50, default: 'UTC' })
  timezone: string;

  @Column({ type: 'boolean', default: false })
  is_template: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // ----------------------
  // Relations
  // ----------------------

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'owner_user_id' })
  owner: User;

  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @OneToMany(() => RoutineBlock, (block) => block.routine)
  blocks: RoutineBlock[];
}
