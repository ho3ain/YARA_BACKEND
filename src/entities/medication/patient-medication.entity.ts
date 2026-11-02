import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Check,
} from 'typeorm';

import { Patient } from '../user-profiles/patient.entity';
import { Medication } from './medication.entity';

import { MedicalCondition } from './medical-condition.entity';
import {
  MEDICATION_APPEARANCE_COLORS,
  MEDICATION_APPEARANCE_ICONS,
} from '../../modules/medication/contracts/medication-appearance.contract';

// Values are source-controlled tokens (not arbitrary user input).
const sqlTokens = (values: readonly string[]) =>
  values.map((value) => `'${value}'`).join(', ');

@Entity({ schema: 'medication', name: 'patient_medications' })
@Check(
  'CHK_medication_appearance_icon',
  `"appearance_icon" IS NULL OR "appearance_icon" IN (${sqlTokens(MEDICATION_APPEARANCE_ICONS)})`,
)
@Check(
  'CHK_medication_appearance_color',
  `"appearance_color" IS NULL OR "appearance_color" IN (${sqlTokens(MEDICATION_APPEARANCE_COLORS)})`,
)
@Index(['patient_id'])
@Index(['medication_id'])
@Index(['patient_id', 'is_active'])
// UQ_patient_medications_active needs to be modified or handled carefully.
// If medication_id is nullable, unique constraint on (patient_id, medication_id) might not work exactly as intended if we want uniqueness for custom_name as well.
// But for now, we'll keep the DB schema updates simple and follow the plan.
@Index('UQ_patient_medications_active', ['patient_id', 'medication_id'], {
  unique: true,
  where: '"is_active" = true AND "medication_id" IS NOT NULL',
})
@Index('UQ_patient_medications_client_id', ['patient_id', 'client_id'], {
  unique: true,
  where: '"client_id" IS NOT NULL',
})
export class PatientMedication {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  patient_medication_id: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  /**
   * Stable identity minted by an offline-first client before the first
   * server request. It is an idempotency/reconciliation key only; the
   * server-generated patient_medication_id remains the primary key.
   */
  @Column({ type: 'uuid', nullable: true, name: 'client_id' })
  client_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'medication_id' })
  medication_id: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'custom_name' })
  custom_name: string | null;

  @Column({
    type: 'varchar',
    length: 50,
    default: 'CATALOG',
    name: 'condition_state',
  })
  condition_state: 'CATALOG' | 'PREFER_NOT_TO_SAY' | 'OTHER';

  @Column({ type: 'uuid', nullable: true, name: 'condition_id' })
  condition_id: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'condition_custom',
  })
  condition_custom: string | null;

  @Column({ type: 'boolean', default: true, name: 'is_active' })
  is_active: boolean;

  /**
   * Patient-entered administration advice for this medication (for example,
   * the exact wording supplied by their prescriber or pharmacist). It is a
   * display note owned by the patient medication, never generated advice.
   */
  @Column({ type: 'text', nullable: true, name: 'intake_advice' })
  intake_advice: string | null;

  /** Optional patient-specific visual identification; null uses the catalog default. */
  @Column({
    type: 'varchar',
    length: 32,
    nullable: true,
    name: 'appearance_icon',
  })
  appearance_icon: string | null;

  @Column({
    type: 'varchar',
    length: 32,
    nullable: true,
    name: 'appearance_color',
  })
  appearance_color: string | null;

  /** Per-medication opt-in to the high-importance reminder presentation. */
  @Column({
    type: 'boolean',
    default: false,
    name: 'critical_reminder_enabled',
  })
  critical_reminder_enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => Medication, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'medication_id' })
  medication: Medication | null;

  @ManyToOne(() => MedicalCondition, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'condition_id' })
  condition: MedicalCondition | null;
}
