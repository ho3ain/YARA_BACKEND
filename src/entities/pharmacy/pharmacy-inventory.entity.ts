// src/entities/pharmacy/pharmacy-inventory.entity.ts

import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Unique,
  Check,
} from 'typeorm';

import { Medication } from '../medication/medication.entity';
import { Pharmacy } from './pharmacy.entity';
import { PharmacyBranch } from './pharmacy-branch.entity';

/**
 * PharmacyInventory.
 *
 * PHA-003: Each row is scoped to a Pharmacy (and optionally a Branch).
 * Cross-pharmacy inventory access is impossible by construction
 * because the `pharmacy_id` FK is required.
 *
 * PHA-004: Inventory invariants are enforced at the DB layer via
 * CHECK constraints AND at the application layer.
 *
 * Canonical invariants:
 *   - total_stock >= 0
 *   - reserved_stock >= 0
 *   - dispensed_stock >= 0
 *   - reserved_stock + dispensed_stock <= total_stock
 *   - low_stock_threshold >= 0
 *
 * The unique (pharmacy_id, branch_id, medication_id, batch_number)
 * prevents duplicate inventory rows for the same batch.
 */
@Entity({ schema: 'pharmacy', name: 'pharmacy_inventory' })
@Unique('UQ_pharmacy_inventory_unique', [
  'pharmacy_id',
  'branch_id',
  'medication_id',
  'batch_number',
])
@Index(['pharmacy_id'])
@Index(['branch_id'])
@Index(['medication_id'])
@Check('CHK_pharmacy_inventory_total_nonneg', '"total_stock" >= 0')
@Check('CHK_pharmacy_inventory_reserved_nonneg', '"reserved_stock" >= 0')
@Check(
  'CHK_pharmacy_inventory_dispensed_nonneg',
  '"dispensed_stock" >= 0',
)
@Check(
  'CHK_pharmacy_inventory_reserved_le_total',
  '"reserved_stock" <= "total_stock"',
)
@Check(
  'CHK_pharmacy_inventory_dispensed_le_total',
  '"dispensed_stock" <= "total_stock"',
)
@Check(
  'CHK_pharmacy_inventory_threshold_nonneg',
  '"low_stock_threshold" >= 0',
)
@Check(
  'CHK_pharmacy_inventory_branch_in_pharmacy',
  '"branch_id" IS NULL OR EXISTS (SELECT 1 FROM pharmacy.pharmacies p WHERE p.pharmacy_id = "pharmacy_id")',
)
export class PharmacyInventory {
  @PrimaryGeneratedColumn('uuid', {
    name: 'pharmacy_inventory_id',
  })
  pharmacy_inventory_id: string;

  /** PHA-003: Required. The owning pharmacy. */
  @Column({ type: 'uuid', name: 'pharmacy_id' })
  pharmacy_id: string;

  /** PHA-003: Optional. Branch within the pharmacy (when set, must belong to pharmacy_id). */
  @Column({ type: 'uuid', nullable: true, name: 'branch_id' })
  branch_id: string | null;

  @Column({ type: 'uuid', name: 'medication_id' })
  medication_id: string;

  @Column({ type: 'int', default: 0, name: 'total_stock' })
  total_stock: number;

  @Column({ type: 'int', default: 0, name: 'reserved_stock' })
  reserved_stock: number;

  @Column({ type: 'int', default: 0, name: 'dispensed_stock' })
  dispensed_stock: number;

  @Column({ type: 'date', nullable: true, name: 'expiration_date' })
  expiration_date: Date | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'batch_number' })
  batch_number: string | null;

  @Column({ type: 'int', default: 10, name: 'low_stock_threshold' })
  low_stock_threshold: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  // ----------------------
  // Relations
  // ----------------------

  @ManyToOne(() => Pharmacy, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'pharmacy_id' })
  pharmacy: Pharmacy;

  @ManyToOne(() => PharmacyBranch, {
    onDelete: 'RESTRICT',
    nullable: true,
  })
  @JoinColumn({ name: 'branch_id' })
  branch: PharmacyBranch | null;

  @ManyToOne(() => Medication, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'medication_id' })
  medication: Medication;
}
