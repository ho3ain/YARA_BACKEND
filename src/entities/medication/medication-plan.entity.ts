import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
  ValueTransformer,
} from 'typeorm';
import {
  MedicationIntervalUnit,
  MedicationPlanType,
} from '../../modules/medication/contracts/medication-plan-schedule.contract';
import { PatientMedication } from './patient-medication.entity';
import { planDateOnly } from '../../modules/reminder-core/utils/planDate.util';

/**
 * MedicationPlan start/end are calendar dates, not instants. The default
 * date persistence path can move a UTC-midnight Date to the previous day
 * when the server process runs in a negative-offset timezone. Converting
 * to the exact YYYY-MM-DD day first keeps the selected start day stable
 * regardless of the process timezone, and hydration returns the canonical
 * UTC-midnight representation already used by existing callers.
 */
export const medicationPlanDateTransformer: ValueTransformer = {
  to: (value: Date | string | null): string | null =>
    planDateOnly(value) ?? null,
  from: (value: string | Date | null): Date | null => {
    const date = planDateOnly(value);
    return date ? new Date(`${date}T00:00:00.000Z`) : null;
  },
};

/** Canonical recurring schedule definition; not a dose occurrence. */
@Entity({ schema: 'medication', name: 'medication_plans' })
@Index(['patient_medication_id'])
@Index('UQ_medication_plans_client_id', ['client_id'], {
  unique: true,
  where: '"client_id" IS NOT NULL',
})
@Check(
  'CHK_medication_plan_cycle_on_days',
  '"cycle_on_days" IS NULL OR "cycle_on_days" > 0',
)
@Check(
  'CHK_medication_plan_cycle_off_days',
  '"cycle_off_days" IS NULL OR "cycle_off_days" > 0',
)
export class MedicationPlan {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  plan_id: string;

  @Column({ type: 'uuid', name: 'patient_medication_id' })
  patient_medication_id: string;

  /**
   * Stable identity minted by an offline-first client before the first
   * server request. It lets a lost-response retry reconcile to this plan;
   * plan_id remains the server primary key.
   */
  @Column({ type: 'uuid', nullable: true, name: 'client_id' })
  client_id: string | null;

  @Column({
    type: 'date',
    name: 'start_date',
    transformer: medicationPlanDateTransformer,
  })
  start_date: Date;

  @Column({
    type: 'date',
    nullable: true,
    name: 'end_date',
    transformer: medicationPlanDateTransformer,
  })
  end_date: Date | null;

  @Column({ type: 'varchar', length: 50, name: 'plan_type' })
  plan_type: MedicationPlanType;

  @Column({ type: 'integer', nullable: true, name: 'frequency_count' })
  frequency_count: number | null;

  @Column({
    type: 'varchar',
    length: 50,
    nullable: true,
    name: 'frequency_unit',
  })
  frequency_unit: MedicationIntervalUnit | null;

  @Column({
    type: 'varchar',
    length: 3,
    array: true,
    nullable: true,
    name: 'specific_days',
  })
  specific_days: string[] | null;

  @Column({
    type: 'time without time zone',
    array: true,
    nullable: true,
    name: 'time_of_day',
  })
  time_of_day: string[] | null;

  /**
   * Patient-configured weekend weekdays (ISO 1..7). These are not inferred
   * from a locale or country: the client only sends them after the user has
   * explicitly chosen which weekdays count as their weekend.
   */
  @Column({
    type: 'varchar',
    length: 3,
    array: true,
    nullable: true,
    name: 'weekend_days',
  })
  weekend_days: string[] | null;

  /** Explicit wall-clock times used instead of time_of_day on weekend_days. */
  @Column({
    type: 'time without time zone',
    array: true,
    nullable: true,
    name: 'weekend_time_of_day',
  })
  weekend_time_of_day: string[] | null;

  @Column({ type: 'integer', nullable: true, name: 'cycle_on_days' })
  cycle_on_days: number | null;

  @Column({ type: 'integer', nullable: true, name: 'cycle_off_days' })
  cycle_off_days: number | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'condition' })
  condition: string | null;

  @Column({
    type: 'varchar',
    length: 50,
    nullable: true,
    name: 'quantity_per_dose',
  })
  quantity_per_dose: string | null;

  /**
   * @deprecated Legacy occurrence timestamp retained temporarily for
   * non-destructive backfill. New runtime logic uses MedicationAdherence.
   */
  @Column({ type: 'timestamptz', nullable: true, name: 'expected_at' })
  expected_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;
}
