import { CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * PharmacistFavoriteMedication — QUICK PRESCRIPTION (P1 §19).
 *
 * An EXPLICIT, user-controlled shortcut: medications this pharmacist starred.
 * It is a productivity list, never a clinical judgement — nothing here is
 * derived from patient data, diagnosis, or suitability, and the product never
 * infers a favorite on the pharmacist's behalf (§2.1, §19).
 *
 * Ownership is the whole model: the composite primary key (pharmacist_id,
 * medication_id) makes "star" idempotent and keeps every row private to its
 * owner. There is no pharmacy-wide or team favorite list in this product, so
 * none is created here (§39).
 *
 * No foreign key to the medication catalog is declared (cross-schema FKs are
 * not a convention in this codebase); instead the service validates the id
 * against the catalog before inserting — the same authority the prescription
 * create path uses — so a favorite can never point at invented medication data.
 */
@Entity({ schema: 'prescription', name: 'pharmacist_favorite_medications' })
@Index(['pharmacist_id', 'created_at'])
export class PharmacistFavoriteMedication {
  @PrimaryColumn({ type: 'uuid', name: 'pharmacist_id' })
  pharmacist_id: string;

  @PrimaryColumn({ type: 'uuid', name: 'medication_id' })
  medication_id: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}
