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
@Check(`"initial_count" >= 0`)
@Check(`"remaining_count" >= 0`)
@Check(`"refill_threshold" >= 0`)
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

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;
}
