import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * ProgressShareAccessLog — audit trail of code redemption attempts.
 *
 * Records ONLY non-sensitive facts: outcome, actor, IP hash, per-code
 * failure counter snapshot. Never the code itself, never a patient name and
 * never health data — the row exists so the owner (and a security review)
 * can answer "who tried, when, and how often did it fail?".
 */
@Entity({ schema: 'progress', name: 'share_access_logs' })
@Index('IX_progress_share_log_code', ['share_code_id', 'created_at'])
@Index('IX_progress_share_log_actor', ['actor_user_id'])
export class ProgressShareAccessLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true, name: 'share_code_id' })
  share_code_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'actor_user_id' })
  actor_user_id: string | null;

  @Column({ type: 'varchar', length: 40 })
  outcome: string;

  @Column({ type: 'varchar', length: 64, nullable: true, name: 'ip_hash' })
  ip_hash: string | null;

  @Column({ type: 'int', nullable: true, name: 'failed_attempts' })
  failed_attempts: number | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}
