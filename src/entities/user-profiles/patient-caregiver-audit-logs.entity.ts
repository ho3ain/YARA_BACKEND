import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';

@Entity({ schema: 'user_profiles', name: 'patient_caregiver_audit_logs' })
export class PatientCaregiverAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  patient_id: string;

  @Column({ nullable: true })
  caregiver_id: string;

  @Column()
  action: string;

  @Column()
  performed_by: string;

  @Column('text', { array: true, nullable: true })
  old_permissions: string[] | null;

  @Column('text', { array: true, nullable: true })
  new_permissions: string[];

  @CreateDateColumn()
  created_at: Date;
}
