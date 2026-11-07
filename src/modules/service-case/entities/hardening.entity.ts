import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Append-only financial ledger. No successful financial row is overwritten. */
@Entity({ schema: 'service_case', name: 'financial_events' })
@Index('IX_financial_events_case', ['case_id', 'event_seq'])
@Index('UQ_financial_events_seq', ['payment_id', 'event_seq'], { unique: true })
@Index('UQ_financial_events_dedupe', ['dedupe_key'], { unique: true })
@Check('CHK_financial_events_amount', '"amount_minor" >= 0')
export class FinancialEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  event_id: string;
  @Column({ type: 'bigint', name: 'event_seq', nullable: true })
  event_seq: number | null;
  @Column({ type: 'varchar', length: 160, name: 'dedupe_key' })
  dedupe_key: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'payment_id' })
  payment_id: string;
  @Column({ type: 'uuid', nullable: true, name: 'refund_id' })
  refund_id: string | null;
  @Column({ type: 'varchar', length: 80, name: 'event_type' })
  event_type: string;
  @Column({ type: 'varchar', length: 30, nullable: true, name: 'from_status' })
  from_status: string | null;
  @Column({ type: 'varchar', length: 30, name: 'to_status' })
  to_status: string;
  @Column({ type: 'bigint', default: 0, name: 'amount_minor' })
  amount_minor: number;
  @Column({ type: 'varchar', length: 8, nullable: true })
  currency: string | null;
  @Column({ type: 'varchar', length: 50, nullable: true })
  gateway: string | null;
  @Column({
    type: 'varchar',
    length: 128,
    nullable: true,
    name: 'transaction_reference',
  })
  transaction_reference: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'actor_user_id' })
  actor_user_id: string | null;
  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'correlation_id',
  })
  correlation_id: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Callback ledger: hashes only; raw gateway/client payloads are never stored. */
@Entity({ schema: 'service_case', name: 'gateway_callbacks' })
@Index('IX_gateway_callbacks_payment', ['payment_id', 'received_at'])
@Index('UQ_gateway_callback_idempotency', ['idempotency_key'], { unique: true })
@Index(
  'UQ_gateway_callback_payload',
  ['gateway', 'payment_reference', 'payload_hash'],
  { unique: true },
)
@Check(
  'CHK_gateway_callback_status',
  `"status" IN ('received','processed','duplicate','rejected','failed')`,
)
export class GatewayCallback {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  callback_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'payment_id' })
  payment_id: string;
  @Column({ type: 'varchar', length: 50 })
  gateway: string;
  @Column({ type: 'varchar', length: 128, name: 'payment_reference' })
  payment_reference: string;
  @Column({ type: 'varchar', length: 128, nullable: true })
  authority: string | null;
  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'signature_hash',
  })
  signature_hash: string | null;
  @Column({ type: 'varchar', length: 64, name: 'payload_hash' })
  payload_hash: string;
  @Column({ type: 'varchar', length: 160, name: 'idempotency_key' })
  idempotency_key: string;
  @Column({ type: 'varchar', length: 30, default: 'received' })
  status: string;
  @Column({ type: 'timestamptz', default: () => 'now()', name: 'received_at' })
  received_at: Date;
  @Column({ type: 'timestamptz', nullable: true, name: 'processed_at' })
  processed_at: Date | null;
  @Column({ type: 'varchar', length: 200, nullable: true, name: 'error_code' })
  error_code: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'financial_event_id' })
  financial_event_id: string | null;
}

@Entity({ schema: 'service_case', name: 'financial_reconciliation_runs' })
@Index('UQ_reconciliation_idempotency', ['idempotency_key'], { unique: true })
@Check(
  'CHK_reconciliation_status',
  `"status" IN ('started','completed','failed','noop')`,
)
export class FinancialReconciliationRun {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  run_id: string;
  @Column({ type: 'varchar', length: 50 })
  gateway: string;
  @Column({ type: 'varchar', length: 160, name: 'idempotency_key' })
  idempotency_key: string;
  @Column({ type: 'uuid', nullable: true, name: 'requested_by' })
  requested_by: string | null;
  @Column({ type: 'varchar', length: 30, default: 'started' })
  status: string;
  @Column({ type: 'timestamptz', default: () => 'now()', name: 'started_at' })
  started_at: Date;
  @Column({ type: 'timestamptz', nullable: true, name: 'finished_at' })
  finished_at: Date | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  findings: Record<string, unknown>;
  @Column({ type: 'varchar', length: 200, nullable: true, name: 'error_code' })
  error_code: string | null;
}

export const ATTACHMENT_SCAN_STATES = [
  'uploaded',
  'quarantined',
  'scanning',
  'clean',
  'rejected',
  'scan_failed',
] as const;
export type AttachmentScanState = (typeof ATTACHMENT_SCAN_STATES)[number];

@Entity({ schema: 'service_case', name: 'attachment_scan_events' })
@Index('IX_attachment_scan_events_attachment', ['attachment_id', 'created_at'])
@Index('UQ_attachment_scan_events_event_seq', ['event_seq'], { unique: true })
@Index('IX_attachment_scan_events_event_order', ['case_id', 'event_seq'])
@Check(
  'CHK_attachment_scan_event_state',
  `"to_state" IN ('uploaded','quarantined','scanning','clean','rejected','scan_failed')`,
)
export class AttachmentScanEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  event_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'attachment_id' })
  attachment_id: string;
  @Column({ type: 'varchar', length: 30, nullable: true, name: 'from_state' })
  from_state: string | null;
  @Column({ type: 'varchar', length: 30, name: 'to_state' })
  to_state: AttachmentScanState;
  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'scanner_name',
  })
  scanner_name: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true, name: 'result_code' })
  result_code: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'actor_user_id' })
  actor_user_id: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;
  @Column({ type: 'bigint', name: 'event_seq', nullable: true })
  event_seq: number | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'service_case', name: 'attachment_scan_jobs' })
@Index('IX_attachment_scan_jobs_pending', [
  'status',
  'lease_expires_at',
  'created_at',
])
@Index('UQ_attachment_scan_jobs_active', ['attachment_id'], {
  unique: true,
  where: `"status" IN ('pending','claimed')`,
})
@Index('UQ_attachment_scan_job_dedupe', ['dedupe_key'], { unique: true })
@Check(
  'CHK_scan_job_status',
  `"status" IN ('pending','claimed','clean','rejected','failed','dead')`,
)
export class AttachmentScanJob {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  scan_job_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'attachment_id' })
  attachment_id: string;
  @Column({ type: 'varchar', length: 30, default: 'pending' })
  status: string;
  @Column({ type: 'int', default: 0 })
  attempts: number;
  @Column({ type: 'int', nullable: true, name: 'max_attempts' })
  max_attempts: number | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'lease_expires_at' })
  lease_expires_at: Date | null;
  @Column({ type: 'varchar', length: 160, name: 'dedupe_key' })
  dedupe_key: string;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'last_error_code',
  })
  last_error_code: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'service_case', name: 'case_consent_events' })
@Index('IX_case_consent_events_consent', ['consent_id', 'created_at'])
@Index('UQ_case_consent_events_event_seq', ['event_seq'], { unique: true })
@Index('IX_case_consent_events_event_order', ['case_id', 'event_seq'])
@Check(
  'CHK_consent_event_type',
  `"event_type" IN ('granted','revoked','expired','superseded','rejected','access_denied')`,
)
export class CaseConsentEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  event_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'consent_id' })
  consent_id: string;
  @Column({ type: 'varchar', length: 60, name: 'event_type' })
  event_type: string;
  @Column({ type: 'uuid', name: 'actor_user_id' })
  actor_user_id: string;
  @Column({ type: 'varchar', length: 80, nullable: true })
  purpose: string | null;
  @Column({ type: 'text', array: true, nullable: true })
  scopes: string[] | null;
  @Column({
    type: 'varchar',
    length: 40,
    nullable: true,
    name: 'policy_version',
  })
  policy_version: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;
  @Column({ type: 'bigint', name: 'event_seq', nullable: true })
  event_seq: number | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'service_case', name: 'outbox_delivery_attempts' })
@Index('IX_outbox_delivery_attempts_outbox', ['outbox_id', 'created_at'])
@Index('UQ_outbox_delivery_attempts_event_seq', ['event_seq'], { unique: true })
@Index('IX_outbox_delivery_attempts_event_order', ['case_id', 'event_seq'])
@Check(
  'CHK_outbox_attempt_status',
  `"status" IN ('sent','failed','skipped','dead')`,
)
export class OutboxDeliveryAttempt {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  attempt_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'outbox_id' })
  outbox_id: string;
  @Column({ type: 'varchar', length: 30 })
  status: string;
  @Column({ type: 'varchar', length: 50, nullable: true })
  provider: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true, name: 'error_code' })
  error_code: string | null;
  @Column({ type: 'int', nullable: true, name: 'latency_ms' })
  latency_ms: number | null;
  @Column({ type: 'bigint', name: 'event_seq', nullable: true })
  event_seq: number | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'service_case', name: 'operational_metric_counters' })
@Check('CHK_metric_value', '"value" >= 0')
export class OperationalMetricCounter {
  @PrimaryColumn({ type: 'varchar', length: 120, name: 'metric_key' })
  metric_key: string;
  @Column({ type: 'bigint', default: 0 })
  value: number;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

export const OUT_OF_SCOPE_CAPABILITIES = [
  'health_record_read',
  'medication_review',
  'realtime_messaging',
  'voice_consultation',
  'video_consultation',
  'unregistered_service_type',
  'unsupported_event_type',
] as const;
export type OutOfScopeCapability = (typeof OUT_OF_SCOPE_CAPABILITIES)[number];

/** Append-only audit of denied out-of-scope capability attempts. No PHI. */
@Entity({ schema: 'service_case', name: 'capability_denials' })
@Index('IX_capability_denials_case', ['case_id', 'created_at'])
@Index('UQ_capability_denials_dedupe', ['dedupe_key'], { unique: true })
@Check(
  'CHK_capability_denial_capability',
  `"capability" IN ('health_record_read','medication_review','realtime_messaging','voice_consultation','video_consultation','subscription','unregistered_service_type','unsupported_event_type')`,
)
export class CapabilityDenial {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  denial_id: string;
  @Column({ type: 'varchar', length: 160, name: 'dedupe_key' })
  dedupe_key: string;
  @Column({ type: 'varchar', length: 80 })
  capability: OutOfScopeCapability;
  @Column({ type: 'uuid', nullable: true, name: 'actor_user_id' })
  actor_user_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'case_id' })
  case_id: string | null;
  @Column({ type: 'varchar', length: 100, name: 'reason_code' })
  reason_code: string;
  @Column({ type: 'varchar', length: 40, default: 'server_guard' })
  source: string;
  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'correlation_id',
  })
  correlation_id: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
