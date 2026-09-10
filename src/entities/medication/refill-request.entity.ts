import {
  Column,
  CreateDateColumn,
  Entity,
  ManyToOne,
  JoinColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

import { PatientMedication } from './patient-medication.entity';
import { Pharmacy } from '../pharmacy/pharmacy.entity';

export type RefillRequestStatus =
  'PENDING' | 'APPROVED' | 'REJECTED' | 'FULFILLED';

/**
 * OPS-060 — the authoritative refill transition graph.
 *
 * The vocabulary is the LOCKED one (OPS-004 ledger contains NO decision
 * adding INFO_REQUESTED/READY — they are deliberately NOT introduced).
 * Product decision (Phase-6 preflight, signed by the owner):
 *   PENDING   → APPROVED | REJECTED (reason required on reject)
 *   APPROVED  → FULFILLED | REJECTED (reason required — pre-delivery reversal)
 *   REJECTED  → terminal (no re-approval without a new explicit contract)
 *   FULFILLED → terminal, IRREVERSIBLE (any transition attempt → 409)
 * Every status write MUST go through RefillStateMachineService + the
 * atomic `WHERE id AND status = current` update — no direct assignment.
 */
export const REFILL_TRANSITIONS: Record<
  RefillRequestStatus,
  readonly RefillRequestStatus[]
> = {
  PENDING: ['APPROVED', 'REJECTED'],
  APPROVED: ['FULFILLED', 'REJECTED'],
  REJECTED: [],
  FULFILLED: [],
};

/** Terminal statuses: no outgoing transitions, ever. */
export const REFILL_TERMINAL_STATUSES: readonly RefillRequestStatus[] = [
  'REJECTED',
  'FULFILLED',
];

@Entity({ schema: 'pharmacy', name: 'refill_requests' })
@Index(['patient_id'])
@Index(['patient_medication_id'])
@Index(['pharmacy_id'])
@Index(['status'])
@Index(
  'UQ_refill_requests_pending_patient_medication',
  ['patient_medication_id'],
  { unique: true, where: '"status" = \'PENDING\'' },
)
export class RefillRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  patient_id: string;

  @Column('uuid')
  patient_medication_id: string;

  /** Null means unassigned refill opportunity; it may be assigned later. */
  @Column({ type: 'uuid', nullable: true })
  pharmacy_id: string | null;

  @Column({
    type: 'varchar',
    length: 16,
    default: 'PENDING',
  })
  status: RefillRequestStatus;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // -------------------------
  // RELATIONS
  // -------------------------

  @ManyToOne(() => PatientMedication, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'patient_medication_id' })
  patientMedication: PatientMedication;

  @ManyToOne(() => Pharmacy, (pharmacy) => pharmacy.refill_requests, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'pharmacy_id' })
  pharmacy: Pharmacy | null;
}
