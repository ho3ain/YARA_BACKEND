import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { ProgressShareCodeStatus } from '../enums/progress-share-code-status.enum';

/**
 * ProgressViewShareCode — a short-lived, read-only grant to view one subject's
 * Progress data, addressed by a 6-digit code.
 *
 * Security properties this table exists to guarantee (all enforced by
 * `ProgressShareCodeService`, not by the client):
 *  - `code_hash` is a SHA-256 of the digits, never the digits themselves: a
 *    database leak cannot be replayed as a valid code;
 *  - `code_hash` is UNIQUE, so a code resolves to exactly one grant and
 *    collisions are detected at generation time rather than silently pointing
 *    at someone else's data;
 *  - `expires_at` + `max_uses`/`use_count` bound the grant in time *and* in
 *    reuse, so "view online" is not a permanent back door;
 *  - `failed_attempts`/`locked_until` implement per-code brute-force lockout —
 *    with only 10^6 codes, an unprotected endpoint is enumerable in minutes;
 *  - `scopes` restricts which tabs the reader sees, and `issued_to_user_id` is
 *    nullable: when it is set, only that account may redeem the code;
 *  - no health data is stored in or derived from the code itself.
 *
 * An index (not a FK) on `patient_id`: the grant must survive profile edits,
 * and deletion of a patient must not orphan a still-valid code silently — the
 * service revokes codes for missing/deleted subjects.
 */
@Entity({ schema: 'progress', name: 'view_share_codes' })
@Index('IX_progress_share_issuer', ['issued_by_user_id', 'status'])
@Index('IX_progress_share_subject', ['patient_id', 'status'])
// A code must resolve to exactly one grant — globally, not just per subject.
@Index('UQ_progress_share_code_hash', ['code_hash'], { unique: true })
// At most one live code per (issuer, subject): "generate" twice in a row should
// rotate, not accumulate grants the user has lost track of.
@Index(
  'UQ_progress_share_active_per_issuer',
  ['issued_by_user_id', 'patient_id'],
  {
    unique: true,
    where: `"status" = 'active'`,
  },
)
export class ProgressViewShareCode {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Account that created the grant (a caregiver or the patient themselves). */
  @Column({ type: 'uuid', name: 'issued_by_user_id' })
  issued_by_user_id: string;

  /** Health subject whose data the code exposes. */
  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  /** Optional: restrict redemption to one known account. */
  @Column({ type: 'uuid', nullable: true, name: 'issued_to_user_id' })
  issued_to_user_id: string | null;

  /** Display-only label of the intended recipient (never used for authZ). */
  @Column({
    type: 'varchar',
    length: 160,
    nullable: true,
    name: 'recipient_label',
  })
  recipient_label: string | null;

  @Column({ type: 'varchar', length: 64, name: 'code_hash' })
  code_hash: string;

  /** First two digits — display hint only ("48…"), useless without the rest. */
  @Column({ type: 'char', length: 2, name: 'code_prefix' })
  code_prefix: string;

  /** Tabs the reader may open, e.g. ['medications','measurements']. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  scopes: string[];

  /** The subject timezone at issue time: grouping/labels are frozen for the report. */
  @Column({ type: 'varchar', length: 64, name: 'timezone' })
  timezone: string;

  @Column({
    type: 'varchar',
    length: 20,
    default: ProgressShareCodeStatus.ACTIVE,
  })
  status: ProgressShareCodeStatus;

  @Column({ type: 'timestamptz', name: 'expires_at' })
  expires_at: Date;

  @Column({ type: 'timestamptz', nullable: true, name: 'revoked_at' })
  revoked_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'first_used_at' })
  first_used_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'last_used_at' })
  last_used_at: Date | null;

  @Column({ type: 'boolean', default: true, name: 'single_use' })
  single_use: boolean;

  @Column({ type: 'int', default: 1, name: 'max_uses' })
  max_uses: number;

  @Column({ type: 'int', default: 0, name: 'use_count' })
  use_count: number;

  @Column({ type: 'int', default: 0, name: 'failed_attempts' })
  failed_attempts: number;

  @Column({ type: 'timestamptz', nullable: true, name: 'locked_until' })
  locked_until: Date | null;

  /** Free-text reason kept for the audit trail (e.g. 'patient request'). */
  @Column({ type: 'varchar', length: 240, nullable: true })
  note: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
