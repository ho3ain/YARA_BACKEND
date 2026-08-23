import {
  Entity,
  Column,
  ManyToOne,
  JoinColumn,
  PrimaryColumn,
  CreateDateColumn,
  DeleteDateColumn,
} from 'typeorm';
import { Patient } from './patient.entity';
import { Caregiver } from './caregiver.entity';
import { CaregiverPermission } from '../../modules/userProfile/enums/caregiver-permission.enum';

/**
 * Canonical Patient–Caregiver authorization relationship.
 * Future consent, verification, and authorization evidence must attach to
 * this relationship boundary rather than creating a parallel access model.
 */
@Entity({ schema: 'user_profiles', name: 'patient_caregivers' })
export class PatientCaregiver {
  @PrimaryColumn({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @PrimaryColumn({ type: 'uuid', name: 'caregiver_id' })
  caregiver_id: string;

  @Column({ type: 'varchar', array: true, nullable: true })
  permissions: CaregiverPermission[] | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deleted_at: Date | null;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => Caregiver, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'caregiver_id' })
  caregiver: Caregiver;
}
