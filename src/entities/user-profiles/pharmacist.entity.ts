import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Check,
} from 'typeorm';

import { User } from '../auth/user.entity';
import { Pharmacy } from '../pharmacy/pharmacy.entity';

/**
 * Pharmacist entity.
 *
 * PHA-001: Canonical identity is `pharmacist_id` (this entity's PK).
 * The `User` link is `user_id` (unique).
 *
 * PHA-002: `pharmacy_id` is preserved as a deprecated legacy field
 * for backfill compatibility. The canonical Pharmacy ownership
 * relation lives on `Pharmacy.owner_pharmacist_id`. New code must
 * not treat `Pharmacist.pharmacy_id` as the ownership source.
 */
@Entity({ schema: 'user_profiles', name: 'pharmacists' })
@Index(['user_id'], { unique: true })
@Index(['pharmacy_id'])
@Check(
  'CHK_pharmacist_license_nonempty',
  'LENGTH("license_number") > 0',
)
export class Pharmacist {
  @PrimaryGeneratedColumn('uuid', {
    name: 'pharmacist_id',
  })
  pharmacist_id: string;

  @Column({ type: 'uuid', unique: true })
  user_id: string;

  /**
   * @deprecated PHA-002. Retained for backfill only.
   * The canonical Pharmacy→Pharmacist ownership is `Pharmacy.owner_pharmacist_id`.
   * New code must not write to this column. Reads should be guarded by
   * "legacy backfill" context.
   */
  @Column({ type: 'uuid', nullable: true })
  pharmacy_id: string | null;

  @Column({ type: 'varchar', length: 100 })
  first_name: string;

  @Column({ type: 'varchar', length: 100 })
  last_name: string;

  @Column({
    type: 'varchar',
    length: 100,
    unique: true,
  })
  license_number: string;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  profile_picture_url: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // ----------------------
  // Relations
  // ----------------------

  @ManyToOne(() => User, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'user_id' })
  user: User;

  /**
   * @deprecated PHA-002. See note on the column above.
   */
  @ManyToOne(() => Pharmacy, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'pharmacy_id' })
  pharmacy: Pharmacy | null;
}
