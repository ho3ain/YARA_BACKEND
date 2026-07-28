import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  UpdateDateColumn,
  JoinColumn,
  OneToOne,
  Index,
} from 'typeorm';

import { PatientMedication } from './patient-medication.entity';

@Entity({
  schema: 'medication',
  name: 'medication_streak',
})
@Index(['patient_medication_id'], { unique: true })
export class MedicationStreak {
  @PrimaryGeneratedColumn('uuid')
  streak_id!: string;

  @Column({ type: 'uuid' })
  patient_medication_id!: string;

  @OneToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patientMedication!: PatientMedication;

  @Column({ type: 'int', default: 0 })
  current_streak!: number;

  @Column({ type: 'int', default: 0 })
  longest_streak!: number;

  @Column({ type: 'date', nullable: true })
  last_taken_date!: Date | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}
