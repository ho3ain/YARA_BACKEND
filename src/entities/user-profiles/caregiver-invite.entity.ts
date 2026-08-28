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
import { CaregiverPermission } from '../../modules/userProfile/enums/caregiver-permission.enum';
import { Patient } from './patient.entity';

@Entity({ schema: 'user_profiles', name: 'caregiver_invites' })
@Index(['patient_id', 'status'])
@Index(['patient_id', 'email'])
export class CaregiverInvite {
  /** Canonical persisted invite identifier. */
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  patient_id: string;

  @Column({ type: 'varchar', length: 255 })
  email: string;

  @Column({ type: 'varchar', length: 255, unique: true })
  token: string;

  @Column({ type: 'varchar', length: 50, default: 'pending' })
  status: string;

  @Column('text', { array: true, nullable: true })
  permissions: CaregiverPermission[] | null;

  @Column({ type: 'timestamptz' })
  expires_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  accepted_at: Date | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;
}
