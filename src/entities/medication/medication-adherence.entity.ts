import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { AdherenceStatus } from '../../modules/medication-adherence/enums/adherence-status.enum';
import { MedicationPlan } from './medication-plan.entity';
import { PatientMedication } from './patient-medication.entity';

/** Canonical expected dose occurrence and adherence projection. */
@Entity({ schema: 'medication', name: 'medication_adherence' })
@Index(['patient_medication_id'])
@Index(['medication_plan_id'])
@Index(['expected_at'])
@Index(
  'UQ_adherence_patient_expected',
  ['patient_medication_id', 'expected_at'],
  { unique: true },
)
export class MedicationAdherence {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  adherence_id: string;

  @Column({ type: 'uuid' })
  patient_medication_id: string;

  @Column({ type: 'uuid' })
  medication_plan_id: string;

  @Column({ type: 'timestamptz' })
  expected_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  taken_at: Date | null;

  @Column({ type: 'enum', enum: AdherenceStatus })
  status: AdherenceStatus;

  @CreateDateColumn()
  created_at: Date;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;

  @ManyToOne(() => MedicationPlan, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'medication_plan_id' })
  medication_plan: MedicationPlan;
}
