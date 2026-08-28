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
import { CaregiverPermission } from '../../modules/userProfile/enums/caregiver-permission.enum';
import { Caregiver } from './caregiver.entity';
import { Patient } from './patient.entity';

@Entity({ schema: 'user_profiles', name: 'patient_caregiver_audit_logs' })
@Index(['patient_id', 'created_at'])
@Index(['caregiver_id'])
@Index(['performed_by'])
export class PatientCaregiverAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  patient_id: string;

  @Column({ type: 'uuid', nullable: true })
  caregiver_id: string | null;

  @Column({ type: 'varchar', length: 100 })
  action: string;

  @Column({ type: 'uuid', nullable: true })
  performed_by: string | null;

  @Column('text', { array: true, nullable: true })
  old_permissions: CaregiverPermission[] | null;

  @Column('text', { array: true, nullable: true })
  new_permissions: CaregiverPermission[] | null;

  @CreateDateColumn()
  created_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => Caregiver, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'caregiver_id' })
  caregiver: Caregiver | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'performed_by' })
  actor: User | null;
}
