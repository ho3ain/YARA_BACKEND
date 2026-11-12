import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Doctor entity — OPS-013, structurally the mirror of `Pharmacist`.
 *
 * PHA-001 symmetry: canonical identity is `doctor_id` (this entity's PK);
 * the User link is `user_id` (unique). There is NO legacy column here and
 * deliberately no relationship fields: per the roadmap risk note, this is a
 * PROFILE only — the doctor↔patient relationship stays in the connection
 * system (locked separation, never merged).
 *
 * The verification fields (`verification_status`/`verified_at`/`verified_by`)
 * are owned by the OPS-014 workflow; NULL means "never entered verification".
 */
@Entity({ schema: 'user_profiles', name: 'doctors' })
@Index(['user_id'], { unique: true })
@Index(['license_number'])
@Index(['verification_status'])
@Check('CHK_doctor_license_nonempty', 'LENGTH("license_number") > 0')
export class Doctor {
  @PrimaryGeneratedColumn('uuid', { name: 'doctor_id' })
  doctor_id: string;

  @Column({ type: 'uuid', unique: true })
  user_id: string;

  @Column({ type: 'varchar', length: 100, name: 'first_name' })
  first_name: string;

  @Column({ type: 'varchar', length: 100, name: 'last_name' })
  last_name: string;

  @Column({ type: 'varchar', length: 100 })
  license_number: string;

  @Column({
    type: 'varchar',
    length: 500,
    nullable: true,
    name: 'profile_picture_url',
  })
  profile_picture_url: string | null;

  /** Lifecycle: PENDING | APPROVED | REJECTED (OPS-014). Every profile starts PENDING. */
  @Column({ type: 'varchar', length: 30, default: 'PENDING' })
  verification_status: string;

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

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
