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

import { PatientMedication } from './patient-medication.entity';

@Entity({ schema: 'medication', name: 'medication_inventory' })
@Index(['patient_medication_id'])
@Check('CHK_medication_inventory_initial_positive', '"initial_count" >= 1')
@Check(
  'CHK_medication_inventory_remaining_range',
  '"remaining_count" >= 0 AND "remaining_count" <= "initial_count"',
)
@Check(
  'CHK_medication_inventory_threshold_range',
  '"refill_threshold" >= 0 AND "refill_threshold" <= "initial_count"',
)
export class MedicationInventory {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  inventory_id: string;

  @Column({ type: 'uuid', unique: true })
  patient_medication_id: string;

  @Column({ type: 'integer' })
  initial_count: number;

  @Column({ type: 'integer', default: 0 })
  remaining_count: number;

  @Column({ type: 'integer', default: 5 })
  refill_threshold: number;

  @Column({
    type: 'timestamptz',
    nullable: true,
  })
  depletion_estimated_at: Date | null;

  @Column({
    type: 'timestamptz',
    nullable: true,
  })
  last_updated_count: Date | null;

  @Column({
    type: 'timestamptz',
    nullable: true,
  })
  last_taken_at: Date | null;

  @Column({ type: 'boolean', default: false })
  refill_in_progress: boolean;

  /**
   * Whether crossing refill_threshold may create the low-stock reminder.
   * Existing rows migrate to true because that was the previous behaviour;
   * inventory tracking itself remains available when this is false.
   */
  @Column({ type: 'boolean', default: true })
  refill_reminder_enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;
}
