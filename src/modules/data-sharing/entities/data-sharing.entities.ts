import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import type {
  DataSharingPurpose,
  DataSharingType,
} from '../../intake/intake.constants';

@Entity({ schema: 'data_sharing', name: 'data_access_requests' })
@Index('ix_data_access_requests_case_status', [
  'case_id',
  'status',
  'created_at',
])
export class DataAccessRequest {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  request_id: string;

  @Column({ type: 'uuid' })
  case_id: string;

  @Column({ type: 'uuid' })
  requester_provider_user_id: string;

  @Column({ type: 'uuid' })
  patient_owner_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  patient_user_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  actual_patient_id: string | null;

  @Column({ type: 'text', array: true })
  requested_data_types: DataSharingType[];

  @Column({ type: 'varchar', length: 64 })
  purpose_code: DataSharingPurpose;

  @Column({ type: 'text' })
  purpose_description: string;

  @Column({ type: 'timestamptz', nullable: true })
  time_range_from: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  time_range_to: Date | null;

  @Column({ type: 'int' })
  requested_duration_hours: number;

  @Column({ type: 'varchar', length: 24, default: 'PENDING' })
  status:
    | 'PENDING'
    | 'APPROVED'
    | 'PARTIALLY_APPROVED'
    | 'REJECTED'
    | 'EXPIRED'
    | 'CANCELLED';

  @Column({ type: 'text', nullable: true })
  decision_note: string | null;

  @Column({ type: 'uuid', nullable: true })
  decided_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decided_at: Date | null;

  @Column({ type: 'timestamptz' })
  expires_at: Date;

  @Column({ type: 'varchar', length: 128, nullable: true })
  idempotency_key: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  archived_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'data_sharing', name: 'data_sharing_grants' })
@Index('ix_data_sharing_grants_live', [
  'provider_user_id',
  'case_id',
  'status',
  'expires_at',
])
@Check('CHK_data_sharing_grants_read_only', `"access_mode" = 'READ_ONLY'`)
export class DataSharingGrant {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  grant_id: string;

  @Column({ type: 'uuid' })
  request_id: string;

  @Column({ type: 'uuid' })
  case_id: string;

  @Column({ type: 'uuid' })
  patient_owner_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  patient_user_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  actual_patient_id: string | null;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'text', array: true })
  allowed_data_types: DataSharingType[];

  @Column({ type: 'varchar', length: 64 })
  purpose_code: string;

  @Column({ type: 'varchar', length: 16, default: 'READ_ONLY' })
  access_mode: 'READ_ONLY';

  @Column({ type: 'timestamptz', nullable: true })
  time_range_from: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  time_range_to: Date | null;

  @Column({ type: 'varchar', length: 24, default: 'ACTIVE' })
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';

  @Column({ type: 'uuid' })
  granted_by: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  granted_at: Date;

  @Column({ type: 'timestamptz' })
  expires_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  revoked_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  revoked_by: string | null;

  @Column({ type: 'text', nullable: true })
  revoke_reason: string | null;

  @Column({ type: 'jsonb' })
  consent_snapshot: Record<string, unknown>;

  @Column({ type: 'int', default: 1 })
  row_version: number;

  @Column({ type: 'timestamptz', nullable: true })
  archived_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'data_sharing', name: 'data_access_logs' })
@Index('ix_data_access_logs_case_time', ['case_id', 'created_at'])
export class DataAccessLog {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  log_id: string;

  @Column({ type: 'uuid', nullable: true })
  grant_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  request_id: string | null;

  @Column({ type: 'uuid' })
  case_id: string;

  @Column({ type: 'uuid' })
  actor_user_id: string;

  @Column({ type: 'varchar', length: 40 })
  actor_role: string;

  @Column({ type: 'varchar', length: 48 })
  action:
    | 'REQUEST_CREATED'
    | 'GRANT_APPROVED'
    | 'GRANT_REJECTED'
    | 'GRANT_REVOKED'
    | 'GRANT_EXPIRED'
    | 'DATA_VIEWED'
    | 'DATA_DOWNLOADED'
    | 'EXPORT_DENIED'
    | 'ACCESS_DENIED'
    | 'ADHERENCE_SUMMARY_VIEWED';

  @Column({ type: 'varchar', length: 40, nullable: true })
  data_type: string | null;

  @Column({ type: 'int', default: 0 })
  record_count: number;

  @Column({ type: 'varchar', length: 16 })
  decision: 'ALLOW' | 'DENY';

  @Column({ type: 'varchar', length: 80 })
  reason_code: string;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

export const DATA_SHARING_ENTITIES = [
  DataAccessRequest,
  DataSharingGrant,
  DataAccessLog,
];
