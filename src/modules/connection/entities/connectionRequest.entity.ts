import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  ConnectionRequestStatus,
} from '../enums/connection-request-status.enum';
import {
  ConnectionTargetType,
  ConnectionType,
} from '../enums/connection-type.enum';

/**
 * ConnectionRequest — Generic pairing request for any connection type.
 *
 * Lifecycle:
 *   PENDING → (Accept) → ACCEPTED  (consumed_at set; Connection created)
 *           → (Reject) → REJECTED
 *           → (TTL)    → EXPIRED
 *           → (Revoke) → REVOKED
 *
 * Security:
 *   - code_hash: SHA-256 of the 6-digit code (NOT plaintext)
 *   - qr_ref_hash: SHA-256 of an opaque random reference (NOT the code)
 *   - The plaintext code and qr_ref are returned ONLY at create time
 *     (and the QR code is the only place the qr_ref is exposed to the user).
 *
 * Indexes:
 *   - code_hash: UNIQUE (one request per active code)
 *   - qr_ref_hash: UNIQUE (one request per active qr_ref)
 *   - requester_account_id + status + created_at: for "my pending requests"
 *   - expires_at: for cleanup jobs
 */
@Entity('connection_requests')
@Index('UQ_connection_request_code', ['code_hash'], { unique: true })
@Index('UQ_connection_request_qr', ['qr_ref_hash'], { unique: true })
@Index('IX_connection_request_requester', [
  'requester_account_id',
  'status',
  'created_at',
])
@Index('IX_connection_request_expires', ['expires_at'])
export class ConnectionRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'requester_account_id' })
  requester_account_id!: string;

  @Column('uuid', { name: 'requester_person_id' })
  requester_person_id!: string;

  @Column('varchar', { length: 50 })
  connection_type!: ConnectionType;

  @Column('varchar', { length: 50 })
  target_type!: ConnectionTargetType;

  @Column('simple-array')
  requested_permissions!: string[];

  @Column('varchar', { length: 64, name: 'code_hash' })
  code_hash!: string;

  @Column('varchar', { length: 64, name: 'qr_ref_hash' })
  qr_ref_hash!: string;

  @Column('timestamptz')
  expires_at!: Date;

  @Column('timestamptz', { name: 'consumed_at', nullable: true })
  consumed_at!: Date | null;

  /** Optional relationship validity requested at invite time (days). */
  @Column('int', { name: 'relationship_duration_days', nullable: true })
  relationship_duration_days!: number | null;

  @Column('varchar', { length: 20, default: 'pending' })
  status!: ConnectionRequestStatus;

  @CreateDateColumn({ name: 'created_at' })
  created_at!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updated_at!: Date;
}
