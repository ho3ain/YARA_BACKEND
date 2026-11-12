import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { MedicationInventory } from './medication-inventory.entity';
import { PatientMedication } from './patient-medication.entity';

export enum MedicationInventoryEventType {
  INITIAL_SETUP = 'initial_setup',
  PACKAGE_ADDED = 'package_added',
  MANUAL_ADJUSTMENT = 'manual_adjustment',
  CONSUMPTION = 'consumption',
}

/**
 * Append-only, patient-visible inventory ledger.
 *
 * The MedicationInventory row remains the current-stock projection. Events
 * explain how that projection changed and provide the durable idempotency
 * boundary for offline package additions and manual corrections: replaying
 * one client_event_id for one inventory can never apply its delta twice.
 */
@Entity({ schema: 'medication', name: 'medication_inventory_events' })
@Index(['patient_medication_id', 'created_at'])
@Index(
  'UQ_medication_inventory_events_client_event',
  ['inventory_id', 'client_event_id'],
  {
    unique: true,
    where: '"client_event_id" IS NOT NULL',
  },
)
@Check('CHK_medication_inventory_events_delta_nonzero', '"quantity_delta" <> 0')
@Check(
  'CHK_medication_inventory_events_result_nonnegative',
  '"resulting_remaining_count" >= 0',
)
export class MedicationInventoryEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  event_id: string;

  @Column({ type: 'uuid', name: 'inventory_id' })
  inventory_id: string;

  @Column({ type: 'uuid', name: 'patient_medication_id' })
  patient_medication_id: string;

  /** Stable client identity for an offline-created stock change. */
  @Column({
    type: 'varchar',
    length: 128,
    nullable: true,
    name: 'client_event_id',
  })
  client_event_id: string | null;

  @Column({
    type: 'varchar',
    length: 32,
    name: 'event_type',
  })
  event_type: MedicationInventoryEventType;

  /** Signed whole-unit change. Package/manual client events are integers. */
  @Column({ type: 'integer', name: 'quantity_delta' })
  quantity_delta: number;

  @Column({ type: 'integer', name: 'resulting_remaining_count' })
  resulting_remaining_count: number;

  @Column({ type: 'varchar', length: 500, nullable: true, name: 'note' })
  note: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'created_by_user_id' })
  created_by_user_id: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => MedicationInventory, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'inventory_id' })
  inventory: MedicationInventory;

  @ManyToOne(() => PatientMedication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_medication_id' })
  patient_medication: PatientMedication;
}
