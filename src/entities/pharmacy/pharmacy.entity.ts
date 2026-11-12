import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  OneToMany,
  ManyToOne,
  JoinColumn,
  Check,
} from 'typeorm';

import { Pharmacist } from '../user-profiles/pharmacist.entity';
import { Prescription } from '../prescription/prescription.entity';
import { RefillRequest } from '../medication/refill-request.entity';

/**
 * Pharmacy entity.
 *
 * PHA-001: Canonical ownership is `owner_pharmacist_id` → `Pharmacist.pharmacist_id`.
 * The previous `owner_id` → `Pharmacist.user_id` link is preserved as
 * `@deprecated` for backfill. New code MUST use `owner_pharmacist_id`.
 *
 * PHA-003: Pharmacy is the canonical owner of PharmacyBranch and
 * PharmacyInventory. Cross-pharmacy access is impossible by construction
 * because the inventory row has its own `pharmacy_id` FK.
 */
@Entity({ schema: 'pharmacy', name: 'pharmacies' })
@Index(['name'])
@Index(['license_number'])
@Index(['owner_pharmacist_id'])
/**
 * RELEASE-VERIFICATION DB-01.
 *
 * One pharmacy per organisation. `1790000000002-OrganizationFoundation` writes
 * `CREATE UNIQUE INDEX IF NOT EXISTS UQ_pharmacies_organization` UNQUOTED, so
 * PostgreSQL folded the identifier to lower case and that is the name actually
 * present in the catalog. The declaration must therefore use the LOWER-CASE
 * name: declaring it as `UQ_pharmacies_organization` would make TypeORM create
 * a second, quoted, case-sensitive index alongside the folded one — a redundant
 * duplicate rather than a match. Without either declaration the CLI model
 * proposes dropping the constraint that keeps an organisation from owning two
 * pharmacy records, which is the anchor of every pharmacy-scoped authorisation
 * decision.
 */
@Index('uq_pharmacies_organization', ['organization_id'], { unique: true })
export class Pharmacy {
  @PrimaryGeneratedColumn('uuid', {
    name: 'pharmacy_id',
  })
  pharmacy_id: string;

  /**
   * Canonical ownership: PHA-001.
   * The pharmacist who owns this pharmacy.
   */
  @Column({ type: 'uuid', name: 'owner_pharmacist_id' })
  owner_pharmacist_id: string;

  /**
   * The organization this pharmacy is the professional profile of (OPS-012).
   * The org is the authorization boundary; this link is how membership
   * resolves to a pharmacy. Null-able until the backfill; UNIQUE.
   */
  @Column({ type: 'uuid', nullable: true, name: 'organization_id' })
  organization_id: string | null;

  /** Verification lifecycle (OPS-014): every pharmacy starts PENDING. */
  @Column({
    type: 'varchar',
    length: 30,
    default: 'PENDING',
    name: 'verification_status',
  })
  verification_status: string;

  /** Stamp set by the org.verify workflow. */
  @Column({ type: 'timestamptz', nullable: true, name: 'verified_at' })
  verified_at: Date | null;

  @Column({ type: 'uuid', nullable: true, name: 'verified_by' })
  verified_by: string | null;

  /** The admin's approve/reject reason (required on reject). */
  @Column({
    type: 'varchar',
    length: 500,
    nullable: true,
    name: 'verified_note',
  })
  verified_note: string | null;

  @ManyToOne(() => Pharmacist, {
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn({
    name: 'owner_pharmacist_id',
    referencedColumnName: 'pharmacist_id',
  })
  owner: Pharmacist;

  /**
   * @deprecated PHA-001. Retained for backfill. Use `owner_pharmacist_id`.
   * The previous JoinColumn referenced `Pharmacist.user_id`; that was
   * incorrect because User identity is not the same as Pharmacist
   * domain identity. The new canonical column is `owner_pharmacist_id`.
   */
  @Column({
    type: 'uuid',
    nullable: true,
  })
  owner_id: string | null;

  @Column({
    type: 'varchar',
    length: 255,
  })
  name: string;

  @Column({
    type: 'text',
    nullable: true,
  })
  address: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  phone_number: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  email: string | null;

  @Column({
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
  })
  latitude: string | null;

  @Column({
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
  })
  longitude: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    unique: true,
  })
  license_number: string;

  @Column({
    type: 'boolean',
    default: true,
  })
  is_active: boolean;

  @CreateDateColumn({
    type: 'timestamptz',
  })
  created_at: Date;

  @UpdateDateColumn({
    type: 'timestamptz',
  })
  updated_at: Date;

  // -------------------------
  // RELATIONS
  // -------------------------

  @OneToMany(() => Prescription, (prescription) => prescription.pharmacy)
  prescriptions: Prescription[];

  @OneToMany(() => RefillRequest, (refillRequest) => refillRequest.pharmacy)
  refill_requests: RefillRequest[];

  @OneToMany(
    () => require('../pharmacy/pharmacy-inventory.entity').PharmacyInventory,
    (inv: any) => inv.pharmacy,
  )
  inventory: any[];
}
