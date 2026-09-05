import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Installation identity for a device that has no account yet (GUEST-001).
 *
 * The credential is a 256-bit random secret the client generates and keeps in
 * the device keystore; the server stores only its SHA-256, so a database dump
 * cannot be replayed as an install token and a leaked row cannot be used to
 * enumerate other installations.
 *
 * Deliberate limits, stated instead of pretended otherwise:
 *   - An install token is scoped to reading/writing *this* installation's own
 *     counters. It is not an authorization to read health data: the export
 *     payload is produced from the linked account, and for an unlinked
 *     principal there is no account data to read at all.
 *   - A reinstall mints a new principal, so a guest can get a fresh free
 *     allowance. That is why the quota is enforced twice: per principal AND a
 *     coarse per-IP daily throttle (`X-Forwarded-For`), and why an exhausted
 *     guest is sent to registration (where the counter follows the account).
 *
 * `linked_user_id` is set once, at registration, and moves the install's
 * history under the new account so nothing is silently dropped.
 */
@Entity({ schema: 'auth', name: 'device_principals' })
@Unique('UQ_device_principals_secret_hash', ['secret_hash'])
@Index(['linked_user_id'])
export class DevicePrincipal {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  principal_id: string;

  @Column({ type: 'varchar', length: 64, name: 'secret_hash' })
  secret_hash: string;

  @Column({ type: 'varchar', length: 16 })
  platform: string;

  @Column({ type: 'varchar', length: 24, nullable: true, name: 'app_version' })
  app_version: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'linked_user_id' })
  linked_user_id: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'linked_at' })
  linked_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'last_seen_at' })
  last_seen_at: Date | null;

  @Column({ type: 'inet', nullable: true })
  ip: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
