import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export const PAYMENT_STATUSES = [
  'initiated',
  'pending',
  'succeeded',
  'failed',
  'expired',
  'partially_refunded',
  'refunded',
  'reconciliation_required',
] as const;
export type CasePaymentStatus = (typeof PAYMENT_STATUSES)[number];

@Entity({ schema: 'service_case', name: 'payments' })
@Index('UQ_payments_case', ['case_id'], { unique: true })
@Index('UQ_payments_reference', ['gateway', 'payment_reference'], {
  unique: true,
})
@Index('UQ_payments_authority', ['gateway', 'authority'], {
  unique: true,
  where: '"authority" IS NOT NULL',
})
@Check('CHK_payments_amount_positive', '"amount_minor" > 0')
@Check(
  'CHK_payments_share',
  '"provider_share_minor" >= 0 AND "commission_minor" >= 0 AND "amount_minor" = "provider_share_minor" + "commission_minor"',
)
@Check(
  'CHK_payments_status',
  `"status" IN ('initiated','pending','succeeded','failed','expired','partially_refunded','refunded','reconciliation_required')`,
)
@Check(
  'CHK_payments_refunded',
  '"refunded_minor" >= 0 AND "refunded_minor" <= "amount_minor"',
)
@Index('UQ_payments_callback_key', ['callback_idempotency_key'], {
  unique: true,
  where: '"callback_idempotency_key" IS NOT NULL',
})
export class CasePayment {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  payment_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'owner_user_id' })
  owner_user_id: string;
  @Column({ type: 'varchar', length: 50 })
  gateway: string;
  @Column({ type: 'varchar', length: 128, name: 'payment_reference' })
  payment_reference: string;
  @Column({ type: 'varchar', length: 128, nullable: true })
  authority: string | null;
  @Column({ type: 'bigint', name: 'amount_minor' })
  amount_minor: number;
  @Column({ type: 'varchar', length: 8 })
  currency: string;
  @Column({ type: 'int', name: 'commission_bps' })
  commission_bps: number;
  @Column({ type: 'bigint', name: 'commission_minor' })
  commission_minor: number;
  @Column({ type: 'bigint', name: 'provider_share_minor' })
  provider_share_minor: number;
  @Column({ type: 'uuid', name: 'pricing_config_id' })
  pricing_config_id: string;
  @Column({ type: 'int', name: 'pricing_version' })
  pricing_version: number;
  @Column({ type: 'varchar', length: 30, default: 'initiated' })
  status: CasePaymentStatus;
  @Column({
    type: 'varchar',
    length: 128,
    nullable: true,
    name: 'transaction_reference',
  })
  transaction_reference: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'verified_at' })
  verified_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'failed_at' })
  failed_at: Date | null;
  @Column({ type: 'jsonb', nullable: true, name: 'policy_snapshot' })
  policy_snapshot: Record<string, unknown> | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'expired_at' })
  expired_at: Date | null;
  @Column({
    type: 'timestamptz',
    nullable: true,
    name: 'reconciliation_due_at',
  })
  reconciliation_due_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'last_reconciled_at' })
  last_reconciled_at: Date | null;
  @Column({ type: 'bigint', default: 0, name: 'refunded_minor' })
  refunded_minor: number;
  @Column({
    type: 'varchar',
    length: 128,
    nullable: true,
    name: 'callback_idempotency_key',
  })
  callback_idempotency_key: string | null;
  @Column({
    type: 'varchar',
    length: 128,
    nullable: true,
    name: 'merchant_reference',
  })
  merchant_reference: string | null;
  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'gateway_transaction_hash',
  })
  gateway_transaction_hash: string | null;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'last_error_code',
  })
  last_error_code: string | null;
  @Column({ type: 'int', default: 0, name: 'verification_attempts' })
  verification_attempts: number;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

export const REFUND_STATUSES = [
  'requested',
  'pending',
  'succeeded',
  'failed',
  'partial',
  'rejected',
  'reconciliation_required',
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

@Entity({ schema: 'service_case', name: 'refunds' })
@Index('IX_refunds_case', ['case_id'])
@Index('UQ_refunds_idempotency', ['case_id', 'idempotency_key'], {
  unique: true,
})
@Check('CHK_refunds_amount_positive', '"amount_minor" > 0')
@Check(
  'CHK_refunds_status',
  `"status" IN ('requested','pending','succeeded','failed','partial','rejected','reconciliation_required')`,
)
export class CaseRefund {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  refund_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'payment_id' })
  payment_id: string;
  @Column({ type: 'bigint', name: 'amount_minor' })
  amount_minor: number;
  @Column({ type: 'varchar', length: 200 })
  reason: string;
  @Column({ type: 'varchar', length: 128, name: 'idempotency_key' })
  idempotency_key: string;
  @Column({ type: 'varchar', length: 30, default: 'requested' })
  status: RefundStatus;
  @Column({ type: 'uuid', name: 'requested_by' })
  requested_by: string;
  @Column({
    type: 'varchar',
    length: 128,
    nullable: true,
    name: 'transaction_reference',
  })
  transaction_reference: string | null;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'last_error_code',
  })
  last_error_code: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'completed_at' })
  completed_at: Date | null;
  @Column({ type: 'jsonb', nullable: true, name: 'policy_snapshot' })
  policy_snapshot: Record<string, unknown> | null;
  @Column({ type: 'uuid', nullable: true, name: 'gateway_callback_id' })
  gateway_callback_id: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()', name: 'requested_at' })
  requested_at: Date;
  @Column({ type: 'timestamptz', nullable: true, name: 'expires_at' })
  expires_at: Date | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Transactional outbox: domain events commit with the mutation and are
 * delivered later by a retrying worker. Payload is METADATA ONLY (no PHI).
 */
@Entity({ schema: 'service_case', name: 'outbox_events' })
@Index('IX_outbox_events_pending', ['status', 'available_at'])
@Index('IX_outbox_events_lease', ['status', 'lease_expires_at'])
@Index('IX_outbox_events_case_order', [
  'case_id',
  'aggregate_seq',
  'created_at',
])
@Index('UQ_outbox_events_dedupe', ['dedupe_key'], { unique: true })
@Check('CHK_outbox_attempts', '"attempts" >= 0')
export class CaseOutboxEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  outbox_id: string;
  @Column({ type: 'varchar', length: 100, name: 'event_type' })
  event_type: string;
  @Column({ type: 'varchar', length: 128, name: 'dedupe_key' })
  dedupe_key: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'recipient_user_id' })
  recipient_user_id: string;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  payload: Record<string, unknown>;
  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status: string;
  @Column({ type: 'int', default: 0 })
  attempts: number;
  @Column({ type: 'timestamptz', name: 'available_at' })
  available_at: Date;
  @Column({ type: 'bigint', nullable: true, name: 'aggregate_seq' })
  aggregate_seq: number | null;
  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'correlation_id',
  })
  correlation_id: string | null;
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'trace_id' })
  trace_id: string | null;
  @Column({
    type: 'varchar',
    length: 40,
    nullable: true,
    name: 'template_version',
  })
  template_version: string | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'delivery_status',
  })
  delivery_status: string;
  @Column({ type: 'timestamptz', nullable: true, name: 'dead_lettered_at' })
  dead_lettered_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'last_attempt_at' })
  last_attempt_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'lease_expires_at' })
  lease_expires_at: Date | null;
  @Column({ type: 'varchar', length: 80, nullable: true, name: 'claimed_by' })
  claimed_by: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'sent_at' })
  sent_at: Date | null;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'last_error_code',
  })
  last_error_code: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
