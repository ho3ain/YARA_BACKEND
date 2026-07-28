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
import { PatientMedication } from './patient-medication.entity';

@Entity({ schema: 'medication', name: 'medication_plans' })
@Index(['patient_medication_id'])
export class MedicationPlan {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  plan_id: string;

  @Column({ type: 'uuid', name: 'patient_medication_id' })
  patient_medication_id: string;

  @Column({ type: 'date', name: 'start_date' })
  start_date: Date;

  @Column({ type: 'date', nullable: true, name: 'end_date' })
  end_date: Date | null;

  @Column({ type: 'varchar', length: 50, name: 'plan_type' })
  plan_type: string;

  @Column({ type: 'integer', nullable: true, name: 'frequency_count' })
  frequency_count: number | null;

  @Column({
    type: 'varchar',
    length: 50,
    nullable: true,
    name: 'frequency_unit',
  })
  frequency_unit: string | null;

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

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'condition' })
  condition: string | null;

  @Column({
    type: 'varchar',
    length: 50,
    nullable: true,
    name: 'quantity_per_dose',
  })
  quantity_per_dose: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @Column({ type: 'timestamp' })
  expected_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;
}
