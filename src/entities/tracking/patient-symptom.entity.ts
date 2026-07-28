import {
  Entity,
  PrimaryColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Patient } from '../user-profiles/patient.entity';

@Entity({ schema: 'tracking', name: 'patient_symptoms' })
@Index(['patient_id'])
@Index(['recorded_at'])
export class PatientSymptom {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  patient_symptom_id: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({ type: 'varchar', length: 255, name: 'symptom_name' })
  symptom_name: string;

  @Column({ type: 'integer', nullable: true, name: 'severity' })
  severity: number | null;

  @Column({ type: 'text', nullable: true, name: 'notes' })
  notes: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()', name: 'recorded_at' })
  recorded_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;
}
