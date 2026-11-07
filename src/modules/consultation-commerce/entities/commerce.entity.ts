import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

import { COMMERCE_SCHEMA } from '../constants';

const S = COMMERCE_SCHEMA;

/** Immutable, versioned, admin-editable business policy (§1 / §13). */
@Entity({ schema: S, name: 'commerce_policies' })
@Index('UQ_commerce_policies_key_version', ['key', 'version'], { unique: true })
export class CommercePolicy {
  @PrimaryColumn({ type: 'uuid' })
  policy_id: string;
  @Column({ type: 'varchar', length: 40 })
  key: string;
  @Column({ type: 'int' })
  version: number;
  @Column({ type: 'jsonb' })
  config: Record<string, unknown>;
  @Column({ type: 'varchar', length: 40, default: 'validated' })
  validation_status: string;
  @Column({ type: 'varchar', length: 40, default: 'owner_frozen' })
  approval_status: string;
  @Column({ type: 'timestamptz', nullable: true })
  effective_from: Date | null;
  @Column({ type: 'varchar', length: 64 })
  config_hash: string;
  @Column({ type: 'varchar', length: 160 })
  change_reason: string;
  @Column({ type: 'uuid' })
  changed_by: string;
  @Column({ type: 'boolean', default: true })
  active: boolean;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Append-only history of every admin change (§13 two laws). */
@Entity({ schema: S, name: 'commerce_policy_changes' })
export class CommercePolicyChange {
  @PrimaryColumn({ type: 'uuid' })
  change_id: string;
  @Column({ type: 'varchar', length: 40 })
  key: string;
  @Column({ type: 'int' })
  from_version: number;
  @Column({ type: 'int' })
  to_version: number;
  @Column({ type: 'uuid' })
  actor_user_id: string;
  @Column({ type: 'varchar', length: 160 })
  reason: string;
  @Column({ type: 'boolean' })
  required_reconfirmation: boolean;
  @Column({ type: 'uuid', nullable: true })
  reconfirmed_by: string | null;
  @Column({ type: 'timestamptz', nullable: true })
  reconfirmed_at: Date | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: S, name: 'user_wallets' })
@Index('UQ_user_wallets_user', ['user_id'], { unique: true })
@Check(
  'CHK_user_wallets_non_negative',
  '"cash_minor" >= 0 AND "compensatory_minor" >= 0',
)
export class UserWallet {
  @PrimaryColumn({ type: 'uuid' })
  wallet_id: string;
  @Column({ type: 'uuid' })
  user_id: string;
  @Column({ type: 'bigint', default: 0 })
  cash_minor: number;
  @Column({ type: 'bigint', default: 0 })
  compensatory_minor: number;
  @Column({ type: 'varchar', length: 8 })
  currency: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @Column({ type: 'timestamptz', nullable: true })
  updated_at: Date | null;
}

/** The Ledger, not a mutable balance, is the financial source of truth (§14). */
@Entity({ schema: S, name: 'wallet_ledger_entries' })
@Index('UQ_wallet_ledger_idempotency', ['idempotency_key'], { unique: true })
@Check('CHK_wallet_ledger_positive', '"amount_minor" > 0')
export class WalletLedgerEntry {
  @PrimaryColumn({ type: 'uuid' })
  entry_id: string;
  @Column({ type: 'uuid' })
  wallet_id: string;
  @Column({ type: 'uuid' })
  user_id: string;
  @Column({ type: 'varchar', length: 20 })
  balance_type: string;
  @Column({ type: 'varchar', length: 10 })
  direction: string;
  @Column({ type: 'bigint' })
  amount_minor: number;
  @Column({ type: 'varchar', length: 60 })
  reason: string;
  @Column({ type: 'varchar', length: 40 })
  reference_type: string;
  @Column({ type: 'uuid', nullable: true })
  reference_id: string | null;
  @Column({ type: 'varchar', length: 160 })
  idempotency_key: string;
  @Column({ type: 'jsonb', default: {} })
  policy_snapshot: Record<string, unknown>;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** §2: two lifetime chances, never money, never monthly. */
@Entity({ schema: S, name: 'free_trial_quotas' })
@Index('UQ_free_trial_quotas_user', ['user_id'], { unique: true })
@Check(
  'CHK_free_trial_bounds',
  '"remaining_count" >= 0 AND "remaining_count" <= "initial_count"',
)
export class FreeTrialQuota {
  @PrimaryColumn({ type: 'uuid' })
  quota_id: string;
  @Column({ type: 'uuid' })
  user_id: string;
  @Column({ type: 'int' })
  initial_count: number;
  @Column({ type: 'int' })
  remaining_count: number;
  @Column({ type: 'boolean', default: false })
  wiped_by_pro: boolean;
  @Column({ type: 'timestamptz', nullable: true })
  wiped_at: Date | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: S, name: 'trial_consumptions' })
@Index('UQ_trial_consumptions_idempotency', ['idempotency_key'], {
  unique: true,
})
export class TrialConsumption {
  @PrimaryColumn({ type: 'uuid' })
  consumption_id: string;
  @Column({ type: 'uuid' })
  user_id: string;
  @Column({ type: 'uuid' })
  case_id: string;
  @Column({ type: 'varchar', length: 30 })
  service_type_key: string;
  @Column({ type: 'varchar', length: 160 })
  idempotency_key: string;
  @Column({ type: 'timestamptz', nullable: true })
  restored_at: Date | null;
  @Column({ type: 'varchar', length: 160, nullable: true })
  restore_reason: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  consumed_at: Date;
}

@Entity({ schema: S, name: 'trial_allocations' })
@Index('UQ_trial_allocations_idempotency', ['idempotency_key'], {
  unique: true,
})
export class TrialAllocation {
  @PrimaryColumn({ type: 'uuid' })
  allocation_id: string;
  @Column({ type: 'uuid' })
  user_id: string;
  @Column({ type: 'int' })
  count: number;
  @Column({ type: 'uuid' })
  actor_user_id: string;
  @Column({ type: 'varchar', length: 160 })
  reason: string;
  @Column({ type: 'varchar', length: 160 })
  idempotency_key: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** §4: three plans, quota/price/duration admin-managed, price NOT decided. */
@Entity({ schema: S, name: 'pro_plans' })
@Index('UQ_pro_plans_key_version', ['key', 'version'], { unique: true })
@Check('CHK_pro_plans_quota_positive', '"quota_per_period" > 0')
export class ProPlan {
  @PrimaryColumn({ type: 'uuid' })
  plan_id: string;
  @Column({ type: 'varchar', length: 60 })
  key: string;
  @Column({ type: 'int' })
  quota_per_period: number;
  @Column({ type: 'bigint', nullable: true })
  price_minor: number | null;
  @Column({ type: 'int', nullable: true })
  duration_days: number | null;
  @Column({ type: 'varchar', length: 8 })
  currency: string;
  @Column({ type: 'boolean', default: false })
  active: boolean;
  @Column({ type: 'int' })
  version: number;
  @Column({ type: 'varchar', length: 40, default: 'awaiting_product_approval' })
  approval_status: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: S, name: 'user_subscriptions' })
@Index('IX_user_subscriptions_user_status', ['user_id', 'status'])
@Check(
  'CHK_subscription_quota_bounds',
  '"quota_used" >= 0 AND "quota_used" <= "quota_total"',
)
export class UserSubscription {
  @PrimaryColumn({ type: 'uuid' })
  subscription_id: string;
  @Column({ type: 'uuid' })
  user_id: string;
  @Column({ type: 'varchar', length: 60 })
  plan_key: string;
  @Column({ type: 'jsonb' })
  plan_snapshot: Record<string, unknown>;
  @Column({ type: 'timestamptz' })
  started_at: Date;
  @Column({ type: 'timestamptz' })
  ends_at: Date;
  @Column({ type: 'int' })
  quota_total: number;
  @Column({ type: 'int' })
  quota_used: number;
  @Column({ type: 'varchar', length: 20 })
  status: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Exactly one quota unit per eligible ticket (§14). */
@Entity({ schema: S, name: 'quota_consumptions' })
@Index('UQ_quota_consumptions_case', ['case_id'], { unique: true })
@Index('UQ_quota_consumptions_idempotency', ['idempotency_key'], {
  unique: true,
})
export class QuotaConsumption {
  @PrimaryColumn({ type: 'uuid' })
  consumption_id: string;
  @Column({ type: 'uuid' })
  subscription_id: string;
  @Column({ type: 'uuid' })
  case_id: string;
  @Column({ type: 'varchar', length: 160 })
  idempotency_key: string;
  @CreateDateColumn({ type: 'timestamptz' })
  consumed_at: Date;
}

/** One independent order/ticket per purchase (§3). */
@Entity({ schema: S, name: 'consultation_orders' })
@Index('UQ_consultation_orders_case', ['case_id'], { unique: true })
@Index('UQ_consultation_orders_idempotency', ['idempotency_key'], {
  unique: true,
})
export class ConsultationOrder {
  @PrimaryColumn({ type: 'uuid' })
  order_id: string;
  @Column({ type: 'uuid' })
  case_id: string;
  @Column({ type: 'uuid' })
  user_id: string;
  @Column({ type: 'varchar', length: 20 })
  method: string;
  @Column({ type: 'varchar', length: 30 })
  service_type_key: string;
  @Column({ type: 'varchar', length: 30 })
  status: string;
  @Column({ type: 'bigint', default: 0 })
  amount_minor: number;
  @Column({ type: 'varchar', length: 8 })
  currency: string;
  @Column({ type: 'jsonb' })
  policy_snapshot: Record<string, unknown>;
  @Column({ type: 'jsonb' })
  price_snapshot: Record<string, unknown>;
  @Column({ type: 'varchar', length: 160 })
  idempotency_key: string;
  @Column({ type: 'varchar', length: 80, nullable: true })
  gateway_error_code: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: S, name: 'provider_wallets' })
@Index('UQ_provider_wallets_provider', ['provider_user_id'], { unique: true })
@Check('CHK_provider_wallet_non_negative', '"balance_minor" >= 0')
export class ProviderWallet {
  @PrimaryColumn({ type: 'uuid' })
  wallet_id: string;
  @Column({ type: 'uuid' })
  provider_user_id: string;
  @Column({ type: 'bigint', default: 0 })
  balance_minor: number;
  @Column({ type: 'bigint', default: 0 })
  settled_minor: number;
  @Column({ type: 'varchar', length: 8 })
  currency: string;
  @Column({ type: 'timestamptz', nullable: true })
  updated_at: Date | null;
}

/** §6: credited only when final answer + completed case, once per case. */
@Entity({ schema: S, name: 'provider_earnings' })
@Index('UQ_provider_earnings_case', ['case_id'], { unique: true })
export class ProviderEarning {
  @PrimaryColumn({ type: 'uuid' })
  earning_id: string;
  @Column({ type: 'uuid' })
  provider_user_id: string;
  @Column({ type: 'uuid' })
  case_id: string;
  @Column({ type: 'bigint' })
  amount_minor: number;
  @Column({ type: 'jsonb' })
  rule_snapshot: Record<string, unknown>;
  @Column({ type: 'varchar', length: 20, default: 'credited' })
  status: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** §6: 14-day manual settlement, no double settlement. */
@Entity({ schema: S, name: 'settlement_runs' })
@Index('UQ_settlement_runs_idempotency', ['idempotency_key'], { unique: true })
export class SettlementRun {
  @PrimaryColumn({ type: 'uuid' })
  run_id: string;
  @Column({ type: 'uuid' })
  provider_user_id: string;
  @Column({ type: 'timestamptz' })
  period_start: Date;
  @Column({ type: 'timestamptz' })
  period_end: Date;
  @Column({ type: 'bigint' })
  gross_minor: number;
  @Column({ type: 'bigint' })
  reserved_minor: number;
  @Column({ type: 'bigint' })
  settleable_minor: number;
  @Column({ type: 'varchar', length: 20 })
  status: string;
  @Column({ type: 'varchar', length: 120, nullable: true })
  payment_reference: string | null;
  @Column({ type: 'uuid', nullable: true })
  confirmed_by: string | null;
  @Column({ type: 'timestamptz', nullable: true })
  confirmed_at: Date | null;
  @Column({ type: 'jsonb' })
  policy_snapshot: Record<string, unknown>;
  @Column({ type: 'varchar', length: 160 })
  idempotency_key: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: S, name: 'consultation_refunds' })
@Index('UQ_consultation_refunds_idempotency', ['idempotency_key'], {
  unique: true,
})
export class ConsultationRefund {
  @PrimaryColumn({ type: 'uuid' })
  refund_id: string;
  @Column({ type: 'uuid' })
  order_id: string;
  @Column({ type: 'uuid' })
  case_id: string;
  @Column({ type: 'varchar', length: 20 })
  method: string;
  @Column({ type: 'varchar', length: 20 })
  result: string;
  @Column({ type: 'bigint', nullable: true })
  amount_minor: number | null;
  @Column({ type: 'varchar', length: 160 })
  reason: string;
  @Column({ type: 'uuid' })
  approved_by: string;
  @Column({ type: 'boolean' })
  automatic: boolean;
  @Column({ type: 'varchar', length: 160 })
  idempotency_key: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** §8: case-bound, short-lived, revocable viewer grant. No public URL. */
@Entity({ schema: S, name: 'medical_file_grants' })
@Index('IX_medical_file_grants_case', ['case_id', 'attachment_id'])
export class MedicalFileGrant {
  @PrimaryColumn({ type: 'uuid' })
  grant_id: string;
  @Column({ type: 'uuid' })
  case_id: string;
  @Column({ type: 'uuid' })
  attachment_id: string;
  @Column({ type: 'uuid' })
  owner_user_id: string;
  @Column({ type: 'uuid', nullable: true })
  provider_user_id: string | null;
  @Column({ type: 'varchar', length: 10 })
  mode: string;
  @Column({ type: 'timestamptz' })
  expires_at: Date;
  @Column({ type: 'timestamptz', nullable: true })
  revoked_at: Date | null;
  @CreateDateColumn({ type: 'timestamptz' })
  issued_at: Date;
}

/** §11: YARA-owned operations centre, no external provider dependency. */
@Entity({ schema: S, name: 'operations_incidents' })
@Index('IX_operations_incidents_domain_status', ['domain', 'status'])
export class OperationsIncident {
  @PrimaryColumn({ type: 'uuid' })
  incident_id: string;
  @Column({ type: 'varchar', length: 40 })
  domain: string;
  @Column({ type: 'varchar', length: 20 })
  severity: string;
  @Column({ type: 'varchar', length: 120 })
  impact: string;
  @Column({ type: 'varchar', length: 120 })
  owner: string;
  @Column({ type: 'varchar', length: 20 })
  status: string;
  @Column({ type: 'varchar', length: 40, nullable: true })
  correlation_type: string | null;
  @Column({ type: 'uuid', nullable: true })
  correlation_id: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true })
  root_cause: string | null;
  @Column({ type: 'jsonb', default: {} })
  fix_verification: Record<string, unknown>;
  @Column({ type: 'timestamptz', nullable: true })
  resolved_at: Date | null;
  @CreateDateColumn({ type: 'timestamptz' })
  started_at: Date;
}

@Entity({ schema: S, name: 'incident_actions' })
@Index('IX_incident_actions_incident', ['incident_id', 'created_at'])
export class IncidentAction {
  @PrimaryColumn({ type: 'uuid' })
  action_id: string;
  @Column({ type: 'uuid' })
  incident_id: string;
  @Column({ type: 'uuid' })
  actor_user_id: string;
  @Column({ type: 'varchar', length: 60 })
  action: string;
  @Column({ type: 'varchar', length: 160 })
  note: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** §11: complete, PHI-free audit of administrator actions. */
@Entity({ schema: S, name: 'admin_action_logs' })
@Index('IX_admin_action_logs_actor', ['actor_user_id', 'created_at'])
export class AdminActionLog {
  @PrimaryColumn({ type: 'uuid' })
  action_log_id: string;
  @Column({ type: 'uuid' })
  actor_user_id: string;
  @Column({ type: 'varchar', length: 60 })
  action: string;
  @Column({ type: 'varchar', length: 160 })
  reason: string;
  @Column({ type: 'varchar', length: 40, nullable: true })
  target_type: string | null;
  @Column({ type: 'uuid', nullable: true })
  target_id: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
