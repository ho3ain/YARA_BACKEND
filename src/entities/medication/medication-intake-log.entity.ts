import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from '../auth/user.entity';
import { MedicationIntakeStatus } from '../../modules/medication/utils/medicationIntakeStatus.enum';
import { MedicationPlan } from './medication-plan.entity';
import { PatientMedication } from './patient-medication.entity';

/**
 * Operational source of truth for recorded medication actions.
 * Adherence is a rebuildable projection and must not replace this log.
 *
 * G-02: `recorded_by_user_id` distinguishes self-logged (Patient) from
 * caregiver-logged intake. Always populated from the authenticated actor.
 */
@Entity({ schema: 'medication', name: 'medication_intake_logs' })
@Index(['patient_medication_id'])
@Index(['medication_plan_id'])
@Index(['taken_at'])
@Index(['expected_at'])
@Index(['recorded_by_user_id'])
@Index(
  'UQ_medication_intake_patient_expected',
  ['patient_medication_id', 'expected_at'],
  { unique: true },
)
export class MedicationIntakeLog {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  log_id: string;

  @Column({ type: 'uuid', name: 'patient_medication_id' })
  patient_medication_id: string;

  @Column({ type: 'uuid', nullable: true, name: 'medication_plan_id' })
  medication_plan_id: string | null;

  /**
   * G-02: Authenticated user who recorded this intake.
   * Nullable for legacy backfill; new writes always set this.
   */
  @Column({ type: 'uuid', nullable: true, name: 'recorded_by_user_id' })
  recorded_by_user_id: string | null;

  /** Null on legacy rows: absence of provenance must not be guessed. */
  @Column({ type: 'varchar', length: 16, nullable: true, name: 'source_type' })
  source_type: 'patient' | 'caregiver' | 'device' | 'imported' | null;

  /** Only set when a trustworthy offline/import pipeline supplies sync time. */
  @Column({ type: 'timestamptz', nullable: true, name: 'synced_at' })
  synced_at: Date | null;

  /** Actual intake time; null for operational MISSED/SKIPPED actions. */
  @Column({ type: 'timestamptz', name: 'taken_at', nullable: true })
  taken_at: Date | null;

  /** Expected occurrence key used to rebuild the adherence projection. */
  @Column({ type: 'timestamptz', name: 'expected_at' })
  expected_at: Date;

  @Column({
    type: 'timestamptz',
    name: 'scheduled_time',
    nullable: true,
  })
  scheduled_time: Date | null;

  @Column({ type: 'enum', enum: MedicationIntakeStatus, name: 'status' })
  status: MedicationIntakeStatus;

  @Column({
    type: 'double precision',
    name: 'dose_taken',
    nullable: true,
  })
  dose_taken: number | null;

  @Column({ type: 'text', name: 'note', nullable: true })
  note: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;

  @ManyToOne(() => MedicationPlan, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'medication_plan_id' })
  medication_plan: MedicationPlan | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'recorded_by_user_id' })
  recorded_by: User | null;
}
