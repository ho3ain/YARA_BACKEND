import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';

import { Patient } from '../user-profiles/patient.entity';
import { Medication } from './medication.entity';

@Entity({ schema: 'medication', name: 'patient_medications' })
@Index(['patient_id'])
@Index(['medication_id'])
@Index(['patient_id', 'is_active'])
@Index(['patient_id', 'medication_id'])
@Index('UQ_patient_medications_active', ['patient_id', 'medication_id'], {
  unique: true,
  where: '"is_active" = true',
})
export class PatientMedication {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  patient_medication_id: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({ type: 'uuid', name: 'medication_id' })
  medication_id: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'custom_name' })
  custom_name: string | null;

  @Column({ type: 'boolean', default: true, name: 'is_active' })
  is_active: boolean;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => Medication, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'medication_id' })
  medication: Medication;
}
