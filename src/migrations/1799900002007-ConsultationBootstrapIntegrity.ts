import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * BOOTSTRAP-001 — make the consultation module work on a PLAIN
 * migrations-only database, not just on the QA seed.
 *
 * Two reproduced defects (both hidden by `qa/seed-consultation-commerce.mjs`):
 *
 *  1. GET /consultation-commerce/entitlements -> 500
 *     `null value in column "quota_id" of relation "free_trial_quotas"
 *      violates not-null constraint`.
 *     Migration 1799900002003 created all 19 commerce tables with a bare
 *     `uuid PRIMARY KEY` (no server default), while the matching entities
 *     declared `@PrimaryColumn` (no generation strategy). Any
 *     `repository.save({...})` without an explicit id therefore inserted NULL.
 *     The QA seed always supplied explicit ids, so every gate passed and the
 *     defect only appeared on a real dev/production-shaped database.
 *
 *     Fix here: give every affected primary key a server-side UUID default.
 *     In code the entities now use `@PrimaryGeneratedColumn('uuid')`, so
 *     TypeORM also generates the id client-side. Both layers are consistent.
 *
 *  2. GET /service-catalog/service-info -> 503 SERVICE_TYPE_NOT_CONFIGURED
 *     (followed by PRICING_NOT_CONFIGURED / SLA / SAFETY errors).
 *     Migration 1799900002000 inserted the frozen `text_consultation` service
 *     type with active=true, but later hardening migrations added
 *     `validation_status` DEFAULT 'pending' and
 *     `approval_status` DEFAULT 'awaiting_product_approval'. `isEffective()`
 *     requires 'validated', so the catalog was unusable. No tariff row was
 *     installed either: `activePricing()` then failed.
 *     The QA seed healed all of this with `ensureServiceType/ensureCatalog/
 *     ensureTechnicalPolicies` — a normal database never ran those.
 *
 *     Fix here: promote exactly the SAME owner-frozen / engineering-validated
 *     bootstrap rows into the migration chain. No product, legal, medical or
 *     provider value is invented:
 *       - service type: 'engineering_validated', no legal text;
 *       - tariff: 500000 IRR / 3000 bps (owner-frozen), explicit shares NULL;
 *       - SLA numeric values come from the already-installed migration 2004;
 *       - safety/assignment policies already exist from migration 2004;
 *       - the additional technical policies use ADMIN_APPROVAL_REQUIRED
 *         placeholders and *_pending = true flags, exactly like the QA seed.
 *
 * Doctor consultation stays inactive. No payment, scanner, notification or
 * legal approval is implied. Idempotent: safe on fresh and seeded databases.
 */

const COMMERCE_UUID_PKS: ReadonlyArray<readonly [string, string]> = [
  ['commerce_policies', 'policy_id'],
  ['commerce_policy_changes', 'change_id'],
  ['user_wallets', 'wallet_id'],
  ['wallet_ledger_entries', 'entry_id'],
  ['free_trial_quotas', 'quota_id'],
  ['trial_consumptions', 'consumption_id'],
  ['trial_allocations', 'allocation_id'],
  ['pro_plans', 'plan_id'],
  ['user_subscriptions', 'subscription_id'],
  ['quota_consumptions', 'consumption_id'],
  ['consultation_orders', 'order_id'],
  ['provider_wallets', 'wallet_id'],
  ['provider_earnings', 'earning_id'],
  ['settlement_runs', 'run_id'],
  ['consultation_refunds', 'refund_id'],
  ['medical_file_grants', 'grant_id'],
  ['operations_incidents', 'incident_id'],
  ['incident_actions', 'action_id'],
  ['admin_action_logs', 'action_log_id'],
];

/** Deterministic ids so `down()` removes exactly the rows this migration adds. */
const SERVICE_TYPE_ID = 'c0000000-0000-4000-8000-000000000001';
const PRICING_CONFIG_ID = 'c1000000-0000-4000-8000-000000000001';
const TECHNICAL_POLICY_IDS = {
  files: 'c2000000-0000-4000-8000-000000000001',
  follow_up: 'c2000000-0000-4000-8000-000000000002',
  consent: 'c2000000-0000-4000-8000-000000000003',
  notifications: 'c2000000-0000-4000-8000-000000000004',
  refund: 'c2000000-0000-4000-8000-000000000005',
  scanner: 'c2000000-0000-4000-8000-000000000006',
  payment_reconciliation: 'c2000000-0000-4000-8000-000000000007',
} as const;

const TECHNICAL_POLICIES: Record<string, Record<string, unknown>> = {
  files: {
    policy_version: 'qa-engineering-1',
    storage_dir: '/tmp/yara-qa-attachments',
    max_bytes: 10 * 1024 * 1024,
    max_files_per_case: 5,
    signed_url_ttl_seconds: 300,
    allowed_mime_types: ['image/jpeg', 'image/png', 'application/pdf'],
  },
  follow_up: { max_followups: 3 },
  consent: {
    policy_version: 'qa-engineering-1',
    max_ttl_minutes: 60,
    approved_purposes: {},
    legal_approval_pending: true,
  },
  notifications: {
    template_version: 'qa-engineering-1',
    outbox_max_attempts: 3,
    templates: {},
    template_approval_pending: true,
  },
  refund: {
    policy_version: 'qa-engineering-1',
    allowed_reasons: [],
    partial_refund_enabled: false,
    automatic_refunds_enabled: false,
    refund_approval_permission: 'consultation.commerce.manage',
  },
  scanner: {
    policy_version: 'qa-engineering-1',
    max_attempts: 3,
    lease_seconds: 60,
    fail_closed: true,
    vendor_decision_pending: true,
  },
  payment_reconciliation: {
    policy_version: 'qa-engineering-1',
    interval_minutes: 5,
    max_attempts: 3,
    stale_after_minutes: 30,
    psp_decision_pending: true,
  },
};

export class ConsultationBootstrapIntegrity1799900002007 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── 1) server-side UUID defaults ──────────────────────────────────────
    for (const [table, column] of COMMERCE_UUID_PKS) {
      await queryRunner.query(
        `ALTER TABLE consultation_commerce.${table}
           ALTER COLUMN ${column} SET DEFAULT uuid_generate_v4()`,
      );
    }

    // ── 2) frozen service type, active + validated ───────────────────────
    // UPDATE first, then INSERT only when absent: the table also carries a
    // partial UNIQUE (domain, key) WHERE active = true, so inserting a second
    // active row with a new id would violate it even with ON CONFLICT.
    await queryRunner.query(
      `UPDATE service_case.service_types
          SET active = true,
              effective_from = COALESCE(effective_from, created_at),
              validation_status = 'validated',
              schema_version = 1,
              approval_status = 'engineering_validated',
              name_fa = 'مشاوره متنی داروساز',
              updated_at = now()
        WHERE domain = 'pharmacist_services'
          AND key = 'text_consultation' AND version = 1`,
    );
    await queryRunner.query(
      `INSERT INTO service_case.service_types
         (service_type_id, domain, key, name_fa, version, active,
          effective_from, validation_status, schema_version, approval_status)
       SELECT $1, 'pharmacist_services', 'text_consultation',
          'مشاوره متنی داروساز', 1, true, now(), 'validated', 1,
          'engineering_validated'
        WHERE NOT EXISTS (
          SELECT 1 FROM service_case.service_types
           WHERE domain='pharmacist_services' AND key='text_consultation' AND version=1
        )
       ON CONFLICT (domain, key, version) DO NOTHING`,
      [SERVICE_TYPE_ID],
    );

    // ── 3) owner-frozen tariff (explicit provider/platform shares stay NULL) ─
    await queryRunner.query(
      `UPDATE service_case.pricing_configs
          SET amount_minor = 500000,
              currency = 'IRR',
              commission_bps = 3000,
              active = true,
              effective_from = COALESCE(effective_from, created_at),
              validation_status = 'validated',
              schema_version = 1,
              approval_status = 'engineering_validated',
              provider_share_minor = NULL,
              platform_share_minor = NULL
        WHERE service_type_id = (SELECT service_type_id FROM service_case.service_types
                WHERE domain='pharmacist_services' AND key='text_consultation' AND version=1)
          AND version = 1`,
    );
    await queryRunner.query(
      `INSERT INTO service_case.pricing_configs
         (pricing_config_id, service_type_id, version, amount_minor,
          currency, commission_bps, active, effective_from,
          validation_status, schema_version, approval_status,
          provider_share_minor, platform_share_minor)
       SELECT $1, st.service_type_id, 1, 500000, 'IRR', 3000, true,
          now(), 'validated', 1, 'engineering_validated', NULL, NULL
         FROM service_case.service_types st
        WHERE st.domain = 'pharmacist_services'
          AND st.key = 'text_consultation' AND st.version = 1
          AND NOT EXISTS (
            SELECT 1 FROM service_case.pricing_configs pc
             WHERE pc.service_type_id = st.service_type_id AND pc.version = 1
          )
       ON CONFLICT (service_type_id, version) DO NOTHING`,
      [PRICING_CONFIG_ID],
    );

    // Heal a pre-existing active SLA / safety / assignment row if hardening
    // migrations left it pending. Values are NOT changed — only the
    // engineering approval state that the QA seed already applies.
    await queryRunner.query(
      `UPDATE service_case.sla_policies
          SET active = true,
              effective_from = COALESCE(effective_from, created_at),
              validation_status = 'validated',
              approval_status = 'engineering_validated'
        WHERE service_type_id = (SELECT service_type_id FROM service_case.service_types
              WHERE domain='pharmacist_services' AND key='text_consultation' AND version=1)
          AND priority='standard' AND version=1`,
    );
    await queryRunner.query(
      `UPDATE service_case.service_policies
          SET active = true,
              effective_from = COALESCE(effective_from, created_at),
              validation_status = 'validated',
              approval_status = 'engineering_validated'
        WHERE domain='pharmacist_services'
          AND key IN ('safety','assignment') AND version=1`,
    );

    // ── 4) remaining technical policies (fail-closed placeholders) ────────
    for (const [key, config] of Object.entries(TECHNICAL_POLICIES)) {
      await queryRunner.query(
        `INSERT INTO service_case.service_policies
           (policy_id, domain, key, version, config, active, effective_from,
            validation_status, schema_version, approval_status)
         SELECT $1::uuid, 'pharmacist_services', $2::varchar, 1, $3::jsonb, true, now(),
            'validated', 1, 'engineering_validated'
        WHERE NOT EXISTS (
          SELECT 1 FROM service_case.service_policies
           WHERE domain='pharmacist_services' AND key=$2::varchar AND version=1
        )
       ON CONFLICT (domain, key, version) DO UPDATE SET
           config = EXCLUDED.config,
           active = true,
           effective_from = COALESCE(service_case.service_policies.effective_from, now()),
           validation_status = 'validated',
           schema_version = 1,
           approval_status = 'engineering_validated'`,
        [
          TECHNICAL_POLICY_IDS[key as keyof typeof TECHNICAL_POLICY_IDS],
          key,
          JSON.stringify(config),
        ],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const id of Object.values(TECHNICAL_POLICY_IDS)) {
      await queryRunner.query(
        `DELETE FROM service_case.service_policies WHERE policy_id = $1::uuid`,
        [id],
      );
    }
    await queryRunner.query(
      `DELETE FROM service_case.pricing_configs WHERE pricing_config_id = $1::uuid`,
      [PRICING_CONFIG_ID],
    );
    // Only remove the service type if THIS migration created it.
    await queryRunner.query(
      `DELETE FROM service_case.service_types
        WHERE service_type_id = $1::uuid
          AND NOT EXISTS (SELECT 1 FROM service_case.service_cases
            WHERE service_type_id = $1::uuid)`,
      [SERVICE_TYPE_ID],
    );
    for (const [table, column] of COMMERCE_UUID_PKS) {
      await queryRunner.query(
        `ALTER TABLE consultation_commerce.${table}
           ALTER COLUMN ${column} DROP DEFAULT`,
      );
    }
  }
}
