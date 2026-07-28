import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';

import { Prescription } from '../prescription/prescription.entity';
import { Medication } from '../medication/medication.entity';

@Entity({ schema: 'prescription', name: 'prescription_items' })
@Index(['prescription_id'])
@Index(['medication_id'])
export class PrescriptionItem {
  @PrimaryGeneratedColumn('uuid', {
    name: 'prescription_item_id',
  })
  prescription_item_id: string;

  @Column({ type: 'uuid', name: 'prescription_id' })
  prescription_id: string;

  @Column({ type: 'uuid', name: 'medication_id' })
  medication_id: string;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'custom_name',
  })
  custom_name: string | null;

  @Column({ type: 'integer', name: 'quantity' })
  quantity: number;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'dosage',
  })
  dosage: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'duration',
  })
  duration: string | null;

  @Column({
    type: 'text',
    nullable: true,
    name: 'instructions',
  })
  instructions: string | null;

  @Column({
    type: 'boolean',
    default: false,
    name: 'is_filled',
  })
  is_filled: boolean;

  @Column({
    type: 'integer',
    default: 0,
    name: 'filled_quantity',
  })
  filled_quantity: number;

  @CreateDateColumn({
    type: 'timestamptz',
    name: 'created_at',
  })
  created_at: Date;

  @UpdateDateColumn({
    type: 'timestamptz',
    name: 'updated_at',
  })
  updated_at: Date;

  // -------------------------
  // RELATIONS
  // -------------------------

  @ManyToOne(() => Prescription, (prescription) => prescription.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'prescription_id',
    referencedColumnName: 'prescription_id', // ✅ FIX
  })
  prescription: Prescription;

  @ManyToOne(() => Medication, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'medication_id',
    referencedColumnName: 'medication_id',
  })
  medication: Medication;
}
