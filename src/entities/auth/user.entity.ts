import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { UserRole } from '../../modules/auth/enums/user-role.enum';

@Entity({ schema: 'auth', name: 'users' })
export class User {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  user_id: string;

  @Column({ type: 'varchar', length: 255, unique: true, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 20, unique: true })
  phone_number: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  password_hash: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  salt: string | null;

  @Column({ type: 'varchar', length: 50, default: UserRole.PATIENT })
  role: UserRole;

  /**
   * The admin who provisioned this account (OPS-010). Null for
   * self-registered accounts — patients and caregivers have no inviter.
   */
  @Column({ type: 'uuid', nullable: true, name: 'invited_by' })
  invited_by: string | null;

  /**
   * True when the initial password was chosen by someone other than the
   * account owner (every admin-provisioned staff account, OPS-010).
   */
  @Column({ type: 'boolean', default: false, name: 'must_change_password' })
  must_change_password: boolean;

  @Column({ type: 'varchar', length: 50, default: 'active' })
  status: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @Column({ type: 'timestamptz', nullable: true, name: 'last_login' })
  last_login: Date | null;

  /**
   * Staff identity (migration 1797100000000). Nullable: accounts created before
   * the column have no stored name, and that absence is not a placeholder.
   */
  @Column({ type: 'varchar', length: 100, nullable: true, name: 'first_name' })
  first_name: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'last_name' })
  last_name: string | null;

  /**
   * Incremented only when a presented password fails verification. 0 after the
   * migration is the column default, not a reconstructed history.
   */
  @Column({ type: 'int', default: 0, name: 'failed_login_count' })
  failed_login_count: number;

  /**
   * Set when the digest is replaced. Access tokens whose `iat` is older are
   * rejected. Null means no replacement has been recorded.
   */
  @Column({ type: 'timestamptz', nullable: true, name: 'password_changed_at' })
  password_changed_at: Date | null;

  @Column({ type: 'boolean', default: false, name: 'onboarding_completed' })
  onboarding_completed: boolean;

  @Column({ type: 'timestamptz', nullable: true, name: 'terms_accepted_at' })
  terms_accepted_at: Date | null;

  @Column({
    type: 'varchar',
    length: 50,
    nullable: true,
    name: 'terms_version',
  })
  terms_version: string | null;

  @Column({
    type: 'varchar',
    length: 10,
    nullable: true,
    name: 'preferred_language',
  })
  preferred_language: string | null;

  /**
   * Account-level presentation and scheduling preferences (SET-001).
   *
   * These live on the account, not on the device, because the server has to
   * agree with the client about them:
   *   - `timezone` decides when a reminder is *due* (a reminder created in
   *     Tehran and a phone set to Berlin must not drift by 3.5 h),
   *   - `recorded_time_policy` decides which timestamp a dose counts against,
   *   - `country_code` selects the medication catalog.
   * `null` timezone means "follow the device", which is the documented default
   * of the preference — the server then falls back to the request's own zone,
   * never to a silently assumed UTC.
   *
   * Clock format and measurement units are here for the same reason plus one:
   * the user expects them to survive a reinstall / second phone. They are
   * *display* policy, never a change to the stored value — `weight` stays in the
   * canonical unit and is converted on render.
   */
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'timezone' })
  timezone: string | null;

  @Column({
    type: 'varchar',
    length: 8,
    default: 'device',
    name: 'clock_format',
  })
  clock_format: 'device' | '12h' | '24h';

  @Column({ type: 'varchar', length: 8, default: 'kg', name: 'weight_unit' })
  weight_unit: 'kg' | 'lb';

  @Column({ type: 'varchar', length: 8, default: 'cm', name: 'height_unit' })
  height_unit: 'cm' | 'ft_in';

  @Column({
    type: 'varchar',
    length: 16,
    default: 'scheduled',
    name: 'recorded_time_policy',
  })
  recorded_time_policy: 'scheduled' | 'actual';

  @Column({
    type: 'boolean',
    default: true,
    name: 'show_continuous_trends',
  })
  show_continuous_trends: boolean;

  @Column({ type: 'varchar', length: 2, default: 'IR', name: 'country_code' })
  country_code: string;
}
