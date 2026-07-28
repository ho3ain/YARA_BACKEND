import {
  Entity,
  PrimaryColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
  Unique,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Patient } from '../user-profiles/patient.entity';

@Entity({ schema: 'tracking', name: 'patient_health_logs' })
@Unique(['patient_id', 'log_date'])
@Index(['patient_id'])
@Index(['log_date'])
export class PatientHealthLog {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  health_log_id: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({ type: 'date', name: 'log_date' })
  log_date: Date;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'mood' })
  mood: string | null;

  @Column({ type: 'integer', nullable: true, name: 'sleep_quality' })
  sleep_quality: number | null;

  @Column({ type: 'text', nullable: true, name: 'general_notes' })
  general_notes: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;
}
