import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';

/**
 * @deprecated Patient is the canonical Measurement Health Subject. This table
 * remains only as a non-destructive adapter for legacy recipient IDs.
 */
@Entity({ schema: 'measurement', name: 'recipients' })
@Index(['owner_user_id'])
@Index(['patient_id'])
@Index(['owner_user_id', 'is_self'])
export class MeasurementRecipient {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true })
  patient_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  owner_user_id: string | null;

  @Column({ type: 'varchar', length: 255 })
  nickname: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  avatar_url: string | null;

  /** @deprecated Self is derived from Patient.user_id. */
  @Column({ type: 'boolean', default: false })
  is_self: boolean;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @ManyToOne(() => Patient, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'owner_user_id' })
  owner: User | null;
}
