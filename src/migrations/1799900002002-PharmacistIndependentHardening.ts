import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sprint 1 — Independent engineering finalization.
 *
 * ADDITIVE ONLY. No product, financial, legal, medical, vendor or release
 * value is seeded. Adds technical boundaries that previous reports only
 * documented: explicit product/legal approval separation, deterministic event
 * ordering, outbox leases, attachment crypto versioning, and an auditable
 * capability-denial table for out-of-scope features.
 *
 * `product_approved` / `legal_approved` are intentionally NEVER written by
 * application code in this repository; only an authorized external decision
 * process may do so. Production policy lookup fails closed without them.
 */
export class PharmacistIndependentHardening1799900002002 implements MigrationInterface {
  name = 'PharmacistIndependentHardening1799900002002';

  private readonly actor = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
  private readonly ops = `NULLIF(current_setting('app.rls_service', true), '') = 'pharmacist-ops'`;
  private adminClause(): string {
    return `(
      NULLIF(current_setting('app.rls_actor_role', true), '') IN ('admin', 'super_admin')
      AND (
        position('service_case.admin.manage' in coalesce(current_setting('app.rls_permissions', true), '')) > 0
        OR position('service_case.catalog.manage' in coalesce(current_setting('app.rls_permissions', true), '')) > 0
        OR position('service_case.finance.manage' in coalesce(current_setting('app.rls_permissions', true), '')) > 0
      )
    )`;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ------------------------------------------------ approval separation
    const configTables = [
      'service_types',
      'service_topics',
      'service_intents',
      'case_form_schemas',
      'pricing_configs',
      'sla_policies',
      'service_policies',
    ];
    for (const table of configTables) {
      await queryRunner.query(`
        ALTER TABLE service_case.${table}
          ADD COLUMN IF NOT EXISTS approval_status varchar(40) NOT NULL DEFAULT 'awaiting_product_approval'`);
      await queryRunner.query(`
        ALTER TABLE service_case.${table} DROP CONSTRAINT IF EXISTS CHK_${table}_approval_status`);
      await queryRunner.query(`
        ALTER TABLE service_case.${table} ADD CONSTRAINT CHK_${table}_approval_status
        CHECK (approval_status IN ('awaiting_product_approval','engineering_validated','product_approved','rejected'))`);
    }
    await queryRunner.query(`
      ALTER TABLE service_case.case_consents
        ADD COLUMN IF NOT EXISTS approval_status varchar(40) NOT NULL DEFAULT 'awaiting_legal_approval'`);
    await queryRunner.query(`
      ALTER TABLE service_case.case_consents DROP CONSTRAINT IF EXISTS CHK_case_consents_approval_status`);
    await queryRunner.query(`
      ALTER TABLE service_case.case_consents ADD CONSTRAINT CHK_case_consents_approval_status
      CHECK (approval_status IN ('awaiting_legal_approval','engineering_validated','legal_approved','rejected'))`);

    // ------------------------------------------------ deterministic event order
    for (const table of [
      'attachment_scan_events',
      'case_consent_events',
      'outbox_delivery_attempts',
    ]) {
      await queryRunner.query(`
        ALTER TABLE service_case.${table}
          ADD COLUMN IF NOT EXISTS event_seq bigserial NOT NULL`);
      await queryRunner.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS UQ_${table}_event_seq
        ON service_case.${table} (event_seq)`);
      await queryRunner.query(`
        CREATE INDEX IF NOT EXISTS IX_${table}_event_order
        ON service_case.${table} (case_id, event_seq)`);
    }

    // ------------------------------------------------ outbox lease/recovery
    await queryRunner.query(`
      ALTER TABLE service_case.outbox_events
        ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
        ADD COLUMN IF NOT EXISTS claimed_by varchar(80)`);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_outbox_events_lease
      ON service_case.outbox_events (status, lease_expires_at)`);

    // ------------------------------------------------ attachment crypto version
    await queryRunner.query(`
      ALTER TABLE service_case.attachments
        ADD COLUMN IF NOT EXISTS crypto_version int NOT NULL DEFAULT 1`);
    await queryRunner.query(`
      ALTER TABLE service_case.attachments DROP CONSTRAINT IF EXISTS CHK_attachments_crypto_version`);
    await queryRunner.query(`
      ALTER TABLE service_case.attachments ADD CONSTRAINT CHK_attachments_crypto_version
      CHECK (crypto_version IN (1,2))`);

    // ------------------------------------------------ auditable scope boundary
    await queryRunner.query(`
      CREATE TABLE service_case.capability_denials (
        denial_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        dedupe_key varchar(160) NOT NULL UNIQUE,
        capability varchar(80) NOT NULL,
        actor_user_id uuid,
        case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        reason_code varchar(100) NOT NULL,
        source varchar(40) NOT NULL DEFAULT 'server_guard',
        correlation_id varchar(64),
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_capability_denial_capability
          CHECK (capability IN ('health_record_read','medication_review','realtime_messaging','voice_consultation','video_consultation','subscription','unregistered_service_type','unsupported_event_type'))
      )`);
    await queryRunner.query(`
      CREATE INDEX IX_capability_denials_case
      ON service_case.capability_denials (case_id, created_at)`);
    await queryRunner.query(`
      ALTER TABLE service_case.capability_denials ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      ALTER TABLE service_case.capability_denials FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY capability_denials_actor_v1 ON service_case.capability_denials
      FOR ALL USING (
        ${this.ops}
        OR ${this.adminClause()}
        OR actor_user_id = ${this.actor}
        OR EXISTS (
          SELECT 1 FROM service_case.service_cases c
          WHERE c.case_id = service_case.capability_denials.case_id
            AND (c.owner_user_id = ${this.actor}
                 OR c.patient_user_id = ${this.actor}
                 OR c.assigned_provider_user_id = ${this.actor})
        )
      ) WITH CHECK (
        ${this.ops}
        OR ${this.adminClause()}
        OR actor_user_id = ${this.actor}
      )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.capability_denials CASCADE`,
    );
    const columns: Array<[string, string]> = [
      ['service_types', 'approval_status'],
      ['service_topics', 'approval_status'],
      ['service_intents', 'approval_status'],
      ['case_form_schemas', 'approval_status'],
      ['pricing_configs', 'approval_status'],
      ['sla_policies', 'approval_status'],
      ['service_policies', 'approval_status'],
      ['case_consents', 'approval_status'],
      ['attachment_scan_events', 'event_seq'],
      ['case_consent_events', 'event_seq'],
      ['outbox_delivery_attempts', 'event_seq'],
      ['outbox_events', 'lease_expires_at'],
      ['outbox_events', 'claimed_by'],
      ['attachments', 'crypto_version'],
    ];
    for (const [table, column] of columns) {
      await queryRunner.query(
        `ALTER TABLE service_case.${table} DROP COLUMN IF EXISTS ${column} CASCADE`,
      );
    }
    for (const table of [
      'service_types',
      'service_topics',
      'service_intents',
      'case_form_schemas',
      'pricing_configs',
      'sla_policies',
      'service_policies',
      'case_consents',
      'attachments',
    ]) {
      await queryRunner.query(
        `ALTER TABLE service_case.${table} DROP CONSTRAINT IF EXISTS CHK_${table}_approval_status`,
      );
      await queryRunner.query(
        `ALTER TABLE service_case.${table} DROP CONSTRAINT IF EXISTS CHK_${table}_crypto_version`,
      );
    }
  }
}
