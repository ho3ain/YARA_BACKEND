// src/entities/medication/pharmacy-inventory.entity.ts

import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

import { Medication } from '../medication/medication.entity';

@Entity('pharmacy_inventory')
export class PharmacyInventory {
  @PrimaryGeneratedColumn('uuid')
  pharmacy_inventory_id: string;

  @Column()
  medication_id: string;

  @ManyToOne(() => Medication, { eager: true })
  @JoinColumn({ name: 'medication_id' })
  medication: Medication;

  @Column({ type: 'int', default: 0 })
  total_stock: number;

  @Column({ type: 'int', default: 0 })
  reserved_stock: number;

  @Column({ type: 'int', default: 0 })
  dispensed_stock: number;

  @Column({ type: 'date', nullable: true })
  expiration_date: Date | null;

  @Column({ type: 'varchar', nullable: true })
  batch_number: string;

  @Column({ type: 'int', default: 10 })
  low_stock_threshold: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
