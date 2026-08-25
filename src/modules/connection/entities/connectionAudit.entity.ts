import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * ConnectionAudit — Lifecycle event log.
 *
 * NO sensitive data is stored here:
 *   - NO access tokens, NO refresh tokens
 *   - NO plaintext codes (only code_hash, which is itself not stored here)
 *   - NO health data
 *   - NO PHI/PII beyond actor_account_id and timestamps
 *
 * Events:
 *   - CONNECTION_REQUEST_CREATED
 *   - CONNECTION_CODE_USED         (lookup by code, with attempt count)
 *   - CONNECTION_QR_SCANNED        (lookup by qr_ref)
 *   - CONNECTION_ACCEPTED
 *   - CONNECTION_REJECTED
 *   - CONNECTION_EXPIRED           (set by cleanup or accept attempt)
 *   - CONNECTION_REVOKED           (requester cancelled)
 *   - CONNECTION_REGENERATED       (old code invalidated, new one created)
 *   - CONNECTION_PERMISSIONS_UPDATED
 *   - CONNECTION_REVOKED_POST_ACCEPT (target revoked after Connection was active)
 *   - CONNECTION_LOOKUP_FAILED     (security: brute-force attempt)
 */
@Entity('connection_audits')
@Index('IX_connection_audit_event_ts', ['event', 'timestamp'])
@Index('IX_connection_audit_request', ['connection_request_id'])
@Index('IX_connection_audit_connection', ['connection_id'])
@Index('IX_connection_audit_actor', ['actor_account_id'])
export class ConnectionAudit {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('varchar', { length: 100 })
  event!: string;

  @Column('uuid', { name: 'connection_request_id', nullable: true })
  connection_request_id!: string | null;

  @Column('uuid', { name: 'connection_id', nullable: true })
  connection_id!: string | null;

  @Column('uuid', { name: 'actor_account_id' })
  actor_account_id!: string;

  @Column('jsonb', { nullable: true })
  metadata!: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'timestamp' })
  timestamp!: Date;
}
