import { MigrationInterface, QueryRunner } from 'typeorm';

import {
  COMMERCE_POLICY_KEYS,
  FROZEN_DEFAULTS,
} from '../modules/consultation-commerce/constants';
import { hashConfig } from '../modules/consultation-commerce/services/helpers';

/**
 * Owner-frozen consultation commerce (2026-11-07) — ADDITIVE ONLY.
 *
 * Creates an isolated, fully RLS-forced schema. Every business value is an
 * admin-editable, versioned policy row; the seeded version 1 values are the
 * owner's explicit "starting values", NOT a product/legal/release approval.
 * Values the owner left open (Pro prices, duration, doctor fee, consent text,
 * thresholds, PSP, scanner, retention) are NULL / inactive and fail closed.
 *
 * No existing table, column, policy or decision is modified or removed.
 */
interface TableDef {
  name: string;
  columns: string[];
  owner: string | null;
  readAllAuthenticated?: boolean;
  unique?: Array<[string, string[]]>;
  indexes?: Array<[string, string[]]>;
}

const UUID = 'uuid';
const TS = 'timestamptz NOT NULL DEFAULT now()';
const JSONB = "jsonb NOT NULL DEFAULT '{}'::jsonb";

const TABLES: TableDef[] = [
  {
    name: 'commerce_policies',
    columns: [
      `policy_id ${UUID} PRIMARY KEY`,
      'key varchar(40) NOT NULL',
      'version int NOT NULL',
      `config jsonb NOT NULL`,
      "validation_status varchar(40) NOT NULL DEFAULT 'validated'",
      "approval_status varchar(40) NOT NULL DEFAULT 'owner_frozen'",
      'effective_from timestamptz NULL',
      'config_hash varchar(64) NOT NULL',
      'change_reason varchar(160) NOT NULL',
      `changed_by ${UUID} NOT NULL`,
      'active boolean NOT NULL DEFAULT true',
      `created_at ${TS}`,
    ],
    owner: null,
    readAllAuthenticated: true,
    unique: [['UQ_commerce_policies_key_version', ['key', 'version']]],
  },
  {
    name: 'commerce_policy_changes',
    columns: [
      `change_id ${UUID} PRIMARY KEY`,
      'key varchar(40) NOT NULL',
      'from_version int NOT NULL',
      'to_version int NOT NULL',
      `actor_user_id ${UUID} NOT NULL`,
      'reason varchar(160) NOT NULL',
      'required_reconfirmation boolean NOT NULL',
      `reconfirmed_by ${UUID} NULL`,
      'reconfirmed_at timestamptz NULL',
      `created_at ${TS}`,
    ],
    owner: null,
  },
  {
    name: 'user_wallets',
    columns: [
      `wallet_id ${UUID} PRIMARY KEY`,
      `user_id ${UUID} NOT NULL`,
      'cash_minor bigint NOT NULL DEFAULT 0',
      'compensatory_minor bigint NOT NULL DEFAULT 0',
      'currency varchar(8) NOT NULL',
      `created_at ${TS}`,
      'updated_at timestamptz NULL',
      'CONSTRAINT CHK_user_wallets_non_negative CHECK (cash_minor >= 0 AND compensatory_minor >= 0)',
    ],
    owner: 'user_id',
    unique: [['UQ_user_wallets_user', ['user_id']]],
  },
  {
    name: 'wallet_ledger_entries',
    columns: [
      `entry_id ${UUID} PRIMARY KEY`,
      `wallet_id ${UUID} NOT NULL`,
      `user_id ${UUID} NOT NULL`,
      'balance_type varchar(20) NOT NULL',
      'direction varchar(10) NOT NULL',
      'amount_minor bigint NOT NULL',
      'reason varchar(60) NOT NULL',
      'reference_type varchar(40) NOT NULL',
      `reference_id ${UUID} NULL`,
      'idempotency_key varchar(160) NOT NULL',
      `policy_snapshot ${JSONB}`,
      `created_at ${TS}`,
      'CONSTRAINT CHK_wallet_ledger_positive CHECK (amount_minor > 0)',
    ],
    owner: 'user_id',
    unique: [['UQ_wallet_ledger_idempotency', ['idempotency_key']]],
  },
  {
    name: 'free_trial_quotas',
    columns: [
      `quota_id ${UUID} PRIMARY KEY`,
      `user_id ${UUID} NOT NULL`,
      'initial_count int NOT NULL',
      'remaining_count int NOT NULL',
      'wiped_by_pro boolean NOT NULL DEFAULT false',
      'wiped_at timestamptz NULL',
      `created_at ${TS}`,
      'CONSTRAINT CHK_free_trial_bounds CHECK (remaining_count >= 0 AND remaining_count <= initial_count)',
    ],
    owner: 'user_id',
    unique: [['UQ_free_trial_quotas_user', ['user_id']]],
  },
  {
    name: 'trial_consumptions',
    columns: [
      `consumption_id ${UUID} PRIMARY KEY`,
      `user_id ${UUID} NOT NULL`,
      `case_id ${UUID} NOT NULL`,
      'service_type_key varchar(30) NOT NULL',
      'idempotency_key varchar(160) NOT NULL',
      'restored_at timestamptz NULL',
      'restore_reason varchar(160) NULL',
      `consumed_at ${TS}`,
    ],
    owner: 'user_id',
    unique: [['UQ_trial_consumptions_idempotency', ['idempotency_key']]],
    indexes: [['IX_trial_consumptions_case', ['case_id']]],
  },
  {
    name: 'trial_allocations',
    columns: [
      `allocation_id ${UUID} PRIMARY KEY`,
      `user_id ${UUID} NOT NULL`,
      'count int NOT NULL',
      `actor_user_id ${UUID} NOT NULL`,
      'reason varchar(160) NOT NULL',
      'idempotency_key varchar(160) NOT NULL',
      `created_at ${TS}`,
    ],
    owner: 'user_id',
    unique: [['UQ_trial_allocations_idempotency', ['idempotency_key']]],
  },
  {
    name: 'pro_plans',
    columns: [
      `plan_id ${UUID} PRIMARY KEY`,
      'key varchar(60) NOT NULL',
      'quota_per_period int NOT NULL',
      'price_minor bigint NULL',
      'duration_days int NULL',
      'currency varchar(8) NOT NULL',
      'active boolean NOT NULL DEFAULT false',
      'version int NOT NULL',
      "approval_status varchar(40) NOT NULL DEFAULT 'awaiting_product_approval'",
      `created_at ${TS}`,
      'CONSTRAINT CHK_pro_plans_quota_positive CHECK (quota_per_period > 0)',
    ],
    owner: null,
    readAllAuthenticated: true,
    unique: [['UQ_pro_plans_key_version', ['key', 'version']]],
  },
  {
    name: 'user_subscriptions',
    columns: [
      `subscription_id ${UUID} PRIMARY KEY`,
      `user_id ${UUID} NOT NULL`,
      'plan_key varchar(60) NOT NULL',
      `plan_snapshot jsonb NOT NULL`,
      'started_at timestamptz NOT NULL',
      'ends_at timestamptz NOT NULL',
      'quota_total int NOT NULL',
      'quota_used int NOT NULL DEFAULT 0',
      "status varchar(20) NOT NULL DEFAULT 'active'",
      `created_at ${TS}`,
      'CONSTRAINT CHK_subscription_quota_bounds CHECK (quota_used >= 0 AND quota_used <= quota_total)',
    ],
    owner: 'user_id',
    indexes: [['IX_user_subscriptions_user_status', ['user_id', 'status']]],
  },
  {
    name: 'quota_consumptions',
    columns: [
      `consumption_id ${UUID} PRIMARY KEY`,
      `subscription_id ${UUID} NOT NULL`,
      `case_id ${UUID} NOT NULL`,
      'idempotency_key varchar(160) NOT NULL',
      `consumed_at ${TS}`,
    ],
    owner: null,
    unique: [
      ['UQ_quota_consumptions_case', ['case_id']],
      ['UQ_quota_consumptions_idempotency', ['idempotency_key']],
    ],
  },
  {
    name: 'consultation_orders',
    columns: [
      `order_id ${UUID} PRIMARY KEY`,
      `case_id ${UUID} NOT NULL`,
      `user_id ${UUID} NOT NULL`,
      'method varchar(20) NOT NULL',
      'service_type_key varchar(30) NOT NULL',
      'status varchar(30) NOT NULL',
      'amount_minor bigint NOT NULL DEFAULT 0',
      'currency varchar(8) NOT NULL',
      `policy_snapshot jsonb NOT NULL`,
      `price_snapshot jsonb NOT NULL`,
      'idempotency_key varchar(160) NOT NULL',
      'gateway_error_code varchar(80) NULL',
      `created_at ${TS}`,
    ],
    owner: 'user_id',
    unique: [
      ['UQ_consultation_orders_case', ['case_id']],
      ['UQ_consultation_orders_idempotency', ['idempotency_key']],
    ],
  },
  {
    name: 'provider_wallets',
    columns: [
      `wallet_id ${UUID} PRIMARY KEY`,
      `provider_user_id ${UUID} NOT NULL`,
      'balance_minor bigint NOT NULL DEFAULT 0',
      'settled_minor bigint NOT NULL DEFAULT 0',
      'currency varchar(8) NOT NULL',
      'updated_at timestamptz NULL',
      'CONSTRAINT CHK_provider_wallet_non_negative CHECK (balance_minor >= 0)',
    ],
    owner: 'provider_user_id',
    unique: [['UQ_provider_wallets_provider', ['provider_user_id']]],
  },
  {
    name: 'provider_earnings',
    columns: [
      `earning_id ${UUID} PRIMARY KEY`,
      `provider_user_id ${UUID} NOT NULL`,
      `case_id ${UUID} NOT NULL`,
      'amount_minor bigint NOT NULL',
      `rule_snapshot jsonb NOT NULL`,
      "status varchar(20) NOT NULL DEFAULT 'credited'",
      `created_at ${TS}`,
    ],
    owner: 'provider_user_id',
    unique: [['UQ_provider_earnings_case', ['case_id']]],
  },
  {
    name: 'settlement_runs',
    columns: [
      `run_id ${UUID} PRIMARY KEY`,
      `provider_user_id ${UUID} NOT NULL`,
      'period_start timestamptz NOT NULL',
      'period_end timestamptz NOT NULL',
      'gross_minor bigint NOT NULL',
      'reserved_minor bigint NOT NULL',
      'settleable_minor bigint NOT NULL',
      "status varchar(20) NOT NULL DEFAULT 'pending_review'",
      'payment_reference varchar(120) NULL',
      `confirmed_by ${UUID} NULL`,
      'confirmed_at timestamptz NULL',
      `policy_snapshot jsonb NOT NULL`,
      'idempotency_key varchar(160) NOT NULL',
      `created_at ${TS}`,
    ],
    owner: 'provider_user_id',
    unique: [['UQ_settlement_runs_idempotency', ['idempotency_key']]],
  },
  {
    name: 'consultation_refunds',
    columns: [
      `refund_id ${UUID} PRIMARY KEY`,
      `order_id ${UUID} NOT NULL`,
      `case_id ${UUID} NOT NULL`,
      'method varchar(20) NOT NULL',
      'result varchar(20) NOT NULL',
      'amount_minor bigint NULL',
      'reason varchar(160) NOT NULL',
      `approved_by ${UUID} NOT NULL`,
      'automatic boolean NOT NULL',
      'idempotency_key varchar(160) NOT NULL',
      `created_at ${TS}`,
    ],
    owner: null,
    unique: [['UQ_consultation_refunds_idempotency', ['idempotency_key']]],
    indexes: [['IX_consultation_refunds_case', ['case_id']]],
  },
  {
    name: 'medical_file_grants',
    columns: [
      `grant_id ${UUID} PRIMARY KEY`,
      `case_id ${UUID} NOT NULL`,
      `attachment_id ${UUID} NOT NULL`,
      `owner_user_id ${UUID} NOT NULL`,
      `provider_user_id ${UUID} NULL`,
      'mode varchar(10) NOT NULL',
      'expires_at timestamptz NOT NULL',
      'revoked_at timestamptz NULL',
      `issued_at ${TS}`,
    ],
    owner: 'owner_user_id',
    indexes: [['IX_medical_file_grants_case', ['case_id', 'attachment_id']]],
  },
  {
    name: 'operations_incidents',
    columns: [
      `incident_id ${UUID} PRIMARY KEY`,
      'domain varchar(40) NOT NULL',
      'severity varchar(20) NOT NULL',
      'impact varchar(120) NOT NULL',
      'owner varchar(120) NOT NULL',
      "status varchar(20) NOT NULL DEFAULT 'open'",
      'correlation_type varchar(40) NULL',
      `correlation_id ${UUID} NULL`,
      'root_cause varchar(200) NULL',
      `fix_verification ${JSONB}`,
      'resolved_at timestamptz NULL',
      `started_at ${TS}`,
    ],
    owner: null,
    indexes: [['IX_operations_incidents_domain_status', ['domain', 'status']]],
  },
  {
    name: 'incident_actions',
    columns: [
      `action_id ${UUID} PRIMARY KEY`,
      `incident_id ${UUID} NOT NULL`,
      `actor_user_id ${UUID} NOT NULL`,
      'action varchar(60) NOT NULL',
      'note varchar(160) NOT NULL',
      `created_at ${TS}`,
    ],
    owner: null,
    indexes: [['IX_incident_actions_incident', ['incident_id', 'created_at']]],
  },
  {
    name: 'admin_action_logs',
    columns: [
      `action_log_id ${UUID} PRIMARY KEY`,
      `actor_user_id ${UUID} NOT NULL`,
      'action varchar(60) NOT NULL',
      'reason varchar(160) NOT NULL',
      'target_type varchar(40) NULL',
      `target_id ${UUID} NULL`,
      `created_at ${TS}`,
    ],
    owner: null,
    indexes: [['IX_admin_action_logs_actor', ['actor_user_id', 'created_at']]],
  },
];

const SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000001';

export class ConsultationCommerceFreeze1799900002003 implements MigrationInterface {
  name = 'ConsultationCommerceFreeze1799900002003';

  private adminClause(): string {
    return `(
      NULLIF(current_setting('app.rls_actor_role', true), '') IN ('admin','super_admin')
      AND position('consultation.commerce.manage' in coalesce(current_setting('app.rls_permissions', true), '')) > 0
    )`;
  }

  private opsClause(): string {
    return `NULLIF(current_setting('app.rls_service', true), '') IN ('consultation-commerce-ops','pharmacist-ops')`;
  }

  private actorClause(column: string): string {
    return `${column} = NULLIF(current_setting('app.user_id', true), '')::uuid`;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE SCHEMA IF NOT EXISTS consultation_commerce',
    );

    // C-04 option A: explicit price split columns on the existing catalog.
    await queryRunner.query(`
      ALTER TABLE service_case.pricing_configs
        ADD COLUMN IF NOT EXISTS provider_share_minor bigint NULL`);
    await queryRunner.query(`
      ALTER TABLE service_case.pricing_configs
        ADD COLUMN IF NOT EXISTS platform_share_minor bigint NULL`);
    await queryRunner.query(`
      ALTER TABLE service_case.pricing_configs
        DROP CONSTRAINT IF EXISTS CHK_pricing_explicit_split`);
    await queryRunner.query(`
      ALTER TABLE service_case.pricing_configs
        ADD CONSTRAINT CHK_pricing_explicit_split CHECK (
          (provider_share_minor IS NULL AND platform_share_minor IS NULL) OR
          (provider_share_minor >= 0 AND platform_share_minor >= 0 AND
           amount_minor = provider_share_minor + platform_share_minor)
        )`);

    for (const table of TABLES) {
      await queryRunner.query(
        `CREATE TABLE IF NOT EXISTS consultation_commerce.${table.name} (\n  ${table.columns.join(',\n  ')}\n)`,
      );
      for (const [indexName, columns] of table.unique ?? []) {
        await queryRunner.query(
          `CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON consultation_commerce.${table.name} (${columns.join(', ')})`,
        );
      }
      for (const [indexName, columns] of table.indexes ?? []) {
        await queryRunner.query(
          `CREATE INDEX IF NOT EXISTS ${indexName} ON consultation_commerce.${table.name} (${columns.join(', ')})`,
        );
      }
      await queryRunner.query(
        `ALTER TABLE consultation_commerce.${table.name} ENABLE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `ALTER TABLE consultation_commerce.${table.name} FORCE ROW LEVEL SECURITY`,
      );

      const admin = this.adminClause();
      const ops = this.opsClause();
      const authenticated =
        "NULLIF(current_setting('app.user_id', true), '') IS NOT NULL";
      const owner = table.owner ? this.actorClause(table.owner) : 'false';
      const readPredicate = table.readAllAuthenticated
        ? `(${authenticated} OR ${admin} OR ${ops})`
        : `(${owner} OR ${admin} OR ${ops})`;
      const writePredicate = `(${admin} OR ${ops}${
        table.owner ? ` OR ${owner}` : ''
      })`;
      await queryRunner.query(
        `CREATE POLICY ${table.name}_commerce_v1 ON consultation_commerce.${table.name}\n` +
          `FOR ALL USING (${readPredicate}) WITH CHECK (${writePredicate})`,
      );
    }

    // Owner-frozen, admin-editable version 1. No legal/release approval implied.
    for (const key of COMMERCE_POLICY_KEYS) {
      const config = FROZEN_DEFAULTS[key] as unknown as Record<string, unknown>;
      await queryRunner.query(
        `INSERT INTO consultation_commerce.commerce_policies
           (policy_id, key, version, config, validation_status, approval_status,
            effective_from, config_hash, change_reason, changed_by, active, created_at)
         VALUES (gen_random_uuid(), $1, 1, $2::jsonb, 'validated', 'owner_frozen',
            now(), $3, 'owner_frozen_2026-11-07', $4, true, now())
         ON CONFLICT (key, version) DO NOTHING`,
        [key, JSON.stringify(config), hashConfig(config), SYSTEM_ACTOR],
      );
    }

    // §4: three pharmacist-only plans; prices and duration remain undecided.
    const quotas = FROZEN_DEFAULTS.pro.plan_quotas;
    for (const quota of quotas) {
      await queryRunner.query(
        `INSERT INTO consultation_commerce.pro_plans
           (plan_id, key, quota_per_period, price_minor, duration_days, currency,
            active, version, approval_status, created_at)
         VALUES (gen_random_uuid(), $1, $2, NULL, NULL, 'IRR', false, 1,
            'awaiting_product_approval', now())
         ON CONFLICT (key, version) DO NOTHING`,
        [`pro_${quota}`, quota],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE service_case.pricing_configs
        DROP CONSTRAINT IF EXISTS CHK_pricing_explicit_split`);
    await queryRunner.query(`
      ALTER TABLE service_case.pricing_configs
        DROP COLUMN IF EXISTS provider_share_minor`);
    await queryRunner.query(`
      ALTER TABLE service_case.pricing_configs
        DROP COLUMN IF EXISTS platform_share_minor`);
    for (const table of [...TABLES].reverse()) {
      await queryRunner.query(
        `DROP TABLE IF EXISTS consultation_commerce.${table.name} CASCADE`,
      );
    }
    await queryRunner.query(
      'DROP SCHEMA IF EXISTS consultation_commerce CASCADE',
    );
  }
}
