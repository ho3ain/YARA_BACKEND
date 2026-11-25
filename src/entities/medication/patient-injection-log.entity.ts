import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { PatientMedication } from './patient-medication.entity';
import { MedicationIntakeLog } from './medication-intake-log.entity';

/**
 * Authoritative patient-level injection history log.
 * Shared across all injectable medications for a given patient.
 */
@Entity({ schema: 'medication', name: 'patient_injection_logs' })
@Index(['patient_id'])
@Index(['patient_medication_id'])
@Index(['intake_log_id'])
@Index(['injected_at'])
@Index(['patient_id', 'is_voided'])
export class PatientInjectionLog {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  id: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({ type: 'uuid', name: 'patient_medication_id' })
  patient_medication_id: string;

  @Column({ type: 'uuid', nullable: true, name: 'intake_log_id' })
  intake_log_id: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'occurrence_id',
  })
  occurrence_id: string | null;

  @Column({ type: 'varchar', length: 80, name: 'injection_site' })
  injection_site: string;

  @Column({ type: 'timestamptz', name: 'injected_at' })
  injected_at: Date;

  @Column({ type: 'boolean', default: false, name: 'is_voided' })
  is_voided: boolean;

  @Column({ type: 'timestamptz', nullable: true, name: 'voided_at' })
  voided_at: Date | null;

  @Column({ type: 'uuid', nullable: true, name: 'created_by_user_id' })
  created_by_user_id: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;

  @ManyToOne(() => MedicationIntakeLog, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'intake_log_id' })
  intake_log: MedicationIntakeLog | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_user_id' })
  created_by: User | null;
}
