import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
  Unique,
  Check,
} from 'typeorm';

import { Pharmacy } from '../pharmacy/pharmacy.entity';
import { Patient } from '../user-profiles/patient.entity';
import { Pharmacist } from '../user-profiles/pharmacist.entity';
import { PrescriptionItem } from './prescription-item.entity';
import { RefillRequest } from '../medication/refill-request.entity';

/**
 * Canonical Prescription Status values (PRE-004).
 *
 *   PENDING     → initial state after creation
 *   ACCEPTED    → pharmacist accepted the prescription
 *   REJECTED    → pharmacist rejected the prescription (terminal)
 *   CONVERTED   → patient (or system) accepted; PatientMedication
 *                  created; terminal
 *   CANCELLED   → cancelled before any side effect; terminal
 *   EXPIRED     → past the valid window; terminal
 *   FILLED      → items fully dispensed; terminal
 *
 * Terminal states: REJECTED, CONVERTED, CANCELLED, EXPIRED, FILLED.
 * No transition is allowed out of a terminal state.
 */
export type PrescriptionStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'CONVERTED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'FILLED';

export const PRESCRIPTION_TERMINAL_STATUSES: ReadonlyArray<PrescriptionStatus> = [
  'REJECTED',
  'CONVERTED',
  'CANCELLED',
  'EXPIRED',
  'FILLED',
];

/**
 * Canonical state machine (PRE-004).
 *
 * PENDING     → ACCEPTED
 * PENDING     → REJECTED        (terminal)
 * PENDING     → CANCELLED       (terminal)
 * PENDING     → CONVERTED       (terminal — direct accept by patient)
 * PENDING     → EXPIRED         (terminal — automatic)
 * ACCEPTED    → FILLED          (terminal)
 * ACCEPTED    → CANCELLED       (terminal)
 */
export const PRESCRIPTION_TRANSITIONS: Record<
  PrescriptionStatus,
  ReadonlyArray<PrescriptionStatus>
> = {
  PENDING: ['ACCEPTED', 'REJECTED', 'CANCELLED', 'CONVERTED', 'EXPIRED'],
  ACCEPTED: ['FILLED', 'CANCELLED'],
  REJECTED: [],
  CONVERTED: [],
  CANCELLED: [],
  EXPIRED: [],
  FILLED: [],
};

@Entity({ schema: 'prescription', name: 'prescriptions' })
@Index(['pharmacy_id'])
@Index(['pharmacist_id'])
@Index(['patient_id'])
@Index(['prescription_date'])
@Index(['status'])
@Index(['idempotency_key'])
@Unique('UQ_prescription_idempotency_key', ['idempotency_key'])
@Check(
  'CHK_prescription_status_valid',
  `"status" IN ('PENDING','ACCEPTED','REJECTED','CONVERTED','CANCELLED','EXPIRED','FILLED')`,
)
export class Prescription {
  @PrimaryGeneratedColumn('uuid', { name: 'prescription_id' })
  prescription_id: string;

  @Column({ type: 'uuid', name: 'pharmacy_id' })
  pharmacy_id: string;

  /**
   * PRE-002: Canonical owner identity is `Pharmacist.pharmacist_id`.
   * The service MUST resolve the user_id to pharmacist_id before write.
   * This column may be null for system-generated prescriptions.
   */
  @Column({ type: 'uuid', name: 'pharmacist_id', nullable: true })
  pharmacist_id: string | null;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'doctor_name',
  })
  doctor_name: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'doctor_license',
  })
  doctor_license: string | null;

  @Column({ type: 'date', name: 'prescription_date' })
  prescription_date: Date;

  @Column({ type: 'text', nullable: true, name: 'notes' })
  notes: string | null;

  @Column({
    type: 'varchar',
    length: 50,
    default: 'PENDING',
    name: 'status',
  })
  status: PrescriptionStatus;

  @Column({ type: 'uuid', name: 'refill_request_id', nullable: true })
  refill_request_id: string | null;

  /**
   * PRE-005: Idempotency key for the create flow. A unique index
   * ensures the same key cannot create two prescriptions.
   */
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'idempotency_key',
  })
  idempotency_key: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  // -------------------------
  // RELATIONS
  // -------------------------

  @ManyToOne(() => Pharmacy, (pharmacy) => pharmacy.prescriptions, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'pharmacy_id',
    referencedColumnName: 'pharmacy_id',
  })
  pharmacy: Pharmacy;

  @ManyToOne(() => Pharmacist, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({
    name: 'pharmacist_id',
    referencedColumnName: 'pharmacist_id',
  })
  pharmacist: Pharmacist | null;

  /**
   * PRE-007: Patient retention safety.
   * `RESTRICT` (not CASCADE) — clinical history must not be
   * destroyed when a Patient is deleted. Soft retention is
   * expected; the Patient module exposes `softDelete` helpers.
   */
  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'patient_id',
    referencedColumnName: 'patient_id',
  })
  patient: Patient;

  @ManyToOne(() => RefillRequest, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({
    name: 'refill_request_id',
    referencedColumnName: 'id',
  })
  refill_request: RefillRequest | null;

  @OneToMany(() => PrescriptionItem, (item) => item.prescription, {
    cascade: false,
  })
  items: PrescriptionItem[];
}
