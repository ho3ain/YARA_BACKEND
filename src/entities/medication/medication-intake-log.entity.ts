import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';

import { PatientMedication } from './patient-medication.entity';
import { MedicationIntakeStatus } from '../../modules/medication/utils/medicationIntakeStatus.enum';

@Entity({ schema: 'medication', name: 'medication_intake_logs' })
@Index(['patient_medication_id'])
@Index(['taken_at'])
@Index(['expected_at'])
@Index(
  'UQ_medication_intake_patient_expected',
  ['patient_medication_id', 'expected_at'],
  {
    unique: true,
  },
)
export class MedicationIntakeLog {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  log_id: string;

  @Column({ type: 'uuid', name: 'patient_medication_id' })
  patient_medication_id: string;

  @Column({ type: 'timestamptz', name: 'taken_at' })
  taken_at: Date;

  @Column({ type: 'timestamptz', name: 'expected_at' })
  expected_at: Date;

  @Column({
    type: 'timestamptz',
    name: 'scheduled_time',
    nullable: true,
  })
  scheduled_time: Date | null;

  @Column({
    type: 'enum',
    enum: MedicationIntakeStatus,
    name: 'status',
  })
  status: MedicationIntakeStatus;

  @Column({
    type: 'double precision',
    name: 'dose_taken',
    nullable: true,
  })
  dose_taken: number | null;

  @Column({
    type: 'text',
    name: 'note',
    nullable: true,
  })
  note: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;
}
