import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from './user.entity';

/**
 * Account-level app-lock state (SEC-001).
 *
 * The PIN itself NEVER reaches this table, and no reversible form of it does:
 * the secret material stays in the device keystore (`expo-secure-store`), see
 * `src/app/state/pinStore.ts` on the client. What is stored here is the policy
 * the account must carry across devices:
 *
 *   - `pin_enabled`      whether an app lock is expected at all (a wiped
 *                        keystore must not silently mean "no PIN was set" when
 *                        another device still shows it enabled),
 *   - `pin_set_at`       for the "PIN was changed on another device" notice,
 *   - `consecutive_failures` / `locked_until`  server-side throttle, so
 *                        re-installing the app does not reset the lockout,
 *   - `recovery_*`       the single-use challenge that lets a user replace a
 *                        forgotten PIN. It holds only the bcrypt hash of a
 *                        6-digit code plus its expiry — never the code, and
 *                        never anything derived from the PIN.
 *
 * `pin_scheme` records which client-side KDF produced the device hash so a
 * future scheme change can be rolled out without locking people out.
 */
@Entity({ schema: 'auth', name: 'user_security_settings' })
@Index(['user_id'], { unique: true })
export class UserSecuritySettings {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  security_id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @Column({ type: 'boolean', default: false, name: 'pin_enabled' })
  pin_enabled: boolean;

  @Column({
    type: 'varchar',
    length: 32,
    default: 'local-hash-v1',
    name: 'pin_scheme',
  })
  pin_scheme: string;

  @Column({ type: 'boolean', default: false, name: 'biometric_enabled' })
  biometric_enabled: boolean;

  @Column({ type: 'timestamptz', nullable: true, name: 'pin_set_at' })
  pin_set_at: Date | null;

  @Column({ type: 'int', default: 0, name: 'consecutive_failures' })
  consecutive_failures: number;

  @Column({ type: 'timestamptz', nullable: true, name: 'locked_until' })
  locked_until: Date | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'recovery_token_hash',
  })
  recovery_token_hash: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'recovery_expires_at' })
  recovery_expires_at: Date | null;

  @Column({
    type: 'varchar',
    length: 16,
    nullable: true,
    name: 'recovery_channel',
  })
  recovery_channel: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
