import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sprint 2 — Final gap remediation for Pharmacist Services.
 *
 * ADDITIVE to 1799900002000; the earlier migration history is NOT rewritten.
 * Adds: policy effective dates/snapshot fields, immutable financial ledger and
 * callback ledger, reconciliation runs, consent history, attachment quarantine
 * lifecycle + scanner jobs/events, outbox delivery attempts, operational
 * metrics, and hardened RLS policies with an explicit admin context.
 *
 * No product, legal, medical or financial VALUE is seeded here. All policy
 * values remain admin-supplied; absent policy / scanner / gateway fails closed.
 */
export class PharmacistServicesHardening1799900002001 implements MigrationInterface {
  name = 'PharmacistServicesHardening1799900002001';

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
    // ------------------------------------------------------------- catalog
    await queryRunner.query(`
      ALTER TABLE service_case.service_types
        ADD COLUMN IF NOT EXISTS effective_from timestamptz,
        ADD COLUMN IF NOT EXISTS validation_status varchar(30) NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS schema_version int NOT NULL DEFAULT 1`);
    await queryRunner.query(`
      ALTER TABLE service_case.service_topics
        ADD COLUMN IF NOT EXISTS effective_from timestamptz,
        ADD COLUMN IF NOT EXISTS validation_status varchar(30) NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS schema_version int NOT NULL DEFAULT 1`);
    await queryRunner.query(`
      ALTER TABLE service_case.service_intents
        ADD COLUMN IF NOT EXISTS effective_from timestamptz,
        ADD COLUMN IF NOT EXISTS validation_status varchar(30) NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS schema_version int NOT NULL DEFAULT 1`);
    await queryRunner.query(`
      ALTER TABLE service_case.case_form_schemas
        ADD COLUMN IF NOT EXISTS effective_from timestamptz,
        ADD COLUMN IF NOT EXISTS validation_status varchar(30) NOT NULL DEFAULT 'pending'`);
    await queryRunner.query(`
      ALTER TABLE service_case.pricing_configs
        ADD COLUMN IF NOT EXISTS validation_status varchar(30) NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS schema_version int NOT NULL DEFAULT 1`);
    await queryRunner.query(`
      ALTER TABLE service_case.sla_policies
        ADD COLUMN IF NOT EXISTS effective_from timestamptz,
        ADD COLUMN IF NOT EXISTS validation_status varchar(30) NOT NULL DEFAULT 'pending'`);
    await queryRunner.query(`
      ALTER TABLE service_case.service_policies
        ADD COLUMN IF NOT EXISTS effective_from timestamptz,
        ADD COLUMN IF NOT EXISTS validation_status varchar(30) NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS schema_version int NOT NULL DEFAULT 1`);
    await queryRunner.query(`
      UPDATE service_case.service_types SET effective_from = created_at WHERE effective_from IS NULL`);
    await queryRunner.query(`
      UPDATE service_case.service_topics SET effective_from = created_at WHERE effective_from IS NULL`);
    await queryRunner.query(`
      UPDATE service_case.service_intents SET effective_from = created_at WHERE effective_from IS NULL`);
    await queryRunner.query(`
      UPDATE service_case.case_form_schemas SET effective_from = created_at WHERE effective_from IS NULL`);
    await queryRunner.query(`
      UPDATE service_case.pricing_configs SET effective_from = created_at WHERE effective_from IS NULL`);
    await queryRunner.query(`
      UPDATE service_case.sla_policies SET effective_from = created_at WHERE effective_from IS NULL`);
    await queryRunner.query(`
      UPDATE service_case.service_policies SET effective_from = created_at WHERE effective_from IS NULL`);

    // --------------------------------------------------------------- cases
    await queryRunner.query(`
      ALTER TABLE service_case.service_cases
        ADD COLUMN IF NOT EXISTS policy_snapshot jsonb,
        ADD COLUMN IF NOT EXISTS policy_snapshot_version int NOT NULL DEFAULT 1`);

    // ------------------------------------------------------------ payments
    await queryRunner.query(`
      ALTER TABLE service_case.payments
        ADD COLUMN IF NOT EXISTS policy_snapshot jsonb,
        ADD COLUMN IF NOT EXISTS expired_at timestamptz,
        ADD COLUMN IF NOT EXISTS reconciliation_due_at timestamptz,
        ADD COLUMN IF NOT EXISTS last_reconciled_at timestamptz,
        ADD COLUMN IF NOT EXISTS refunded_minor bigint NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS callback_idempotency_key varchar(128),
        ADD COLUMN IF NOT EXISTS merchant_reference varchar(128),
        ADD COLUMN IF NOT EXISTS gateway_transaction_hash varchar(64)`);
    await queryRunner.query(`
      ALTER TABLE service_case.payments DROP CONSTRAINT IF EXISTS CHK_payments_status`);
    await queryRunner.query(`
      ALTER TABLE service_case.payments ADD CONSTRAINT CHK_payments_status
      CHECK (status IN ('initiated','pending','succeeded','failed','expired','partially_refunded','refunded','reconciliation_required'))`);
    await queryRunner.query(`
      UPDATE service_case.payments SET status = 'succeeded' WHERE status = 'verified'`);
    await queryRunner.query(`
      UPDATE service_case.payments SET status = 'reconciliation_required' WHERE status = 'pending_reconciliation'`);
    await queryRunner.query(`
      ALTER TABLE service_case.payments ADD CONSTRAINT CHK_payments_refunded
      CHECK (refunded_minor >= 0 AND refunded_minor <= amount_minor)`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS UQ_payments_callback_key
      ON service_case.payments (callback_idempotency_key)
      WHERE callback_idempotency_key IS NOT NULL`);

    await queryRunner.query(`
      ALTER TABLE service_case.refunds
        ADD COLUMN IF NOT EXISTS policy_snapshot jsonb,
        ADD COLUMN IF NOT EXISTS gateway_callback_id uuid,
        ADD COLUMN IF NOT EXISTS requested_at timestamptz NOT NULL DEFAULT now(),
        ADD COLUMN IF NOT EXISTS expires_at timestamptz`);
    await queryRunner.query(`
      ALTER TABLE service_case.refunds DROP CONSTRAINT IF EXISTS CHK_refunds_status`);
    await queryRunner.query(`
      ALTER TABLE service_case.refunds ADD CONSTRAINT CHK_refunds_status
      CHECK (status IN ('requested','pending','succeeded','failed','partial','rejected','reconciliation_required'))`);

    // ---------------------------------------------------------- attachments
    await queryRunner.query(`
      ALTER TABLE service_case.attachments
        ADD COLUMN IF NOT EXISTS scan_state varchar(30) NOT NULL DEFAULT 'quarantined',
        ADD COLUMN IF NOT EXISTS scan_attempts int NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS scan_last_error_code varchar(200),
        ADD COLUMN IF NOT EXISTS scan_started_at timestamptz,
        ADD COLUMN IF NOT EXISTS scanned_at timestamptz,
        ADD COLUMN IF NOT EXISTS scanner_name varchar(100),
        ADD COLUMN IF NOT EXISTS quarantined_at timestamptz NOT NULL DEFAULT now(),
        ADD COLUMN IF NOT EXISTS released_at timestamptz,
        ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
        ADD COLUMN IF NOT EXISTS scan_policy_version varchar(40),
        ADD COLUMN IF NOT EXISTS scan_result_digest varchar(64)`);
    await queryRunner.query(`
      ALTER TABLE service_case.attachments DROP CONSTRAINT IF EXISTS CHK_attachments_scan_state`);
    await queryRunner.query(`
      ALTER TABLE service_case.attachments ADD CONSTRAINT CHK_attachments_scan_state
      CHECK (scan_state IN ('uploaded','quarantined','scanning','clean','rejected','scan_failed'))`);
    await queryRunner.query(`
      UPDATE service_case.attachments SET scan_state = 'quarantined' WHERE scan_state = 'uploaded'`);

    // ------------------------------------------------------------- consents
    await queryRunner.query(`
      ALTER TABLE service_case.case_consents
        ADD COLUMN IF NOT EXISTS consent_text_version varchar(40),
        ADD COLUMN IF NOT EXISTS approved_purpose_version varchar(40),
        ADD COLUMN IF NOT EXISTS policy_snapshot jsonb,
        ADD COLUMN IF NOT EXISTS source varchar(40) NOT NULL DEFAULT 'patient_api',
        ADD COLUMN IF NOT EXISTS supersedes_consent_id uuid,
        ADD COLUMN IF NOT EXISTS revocation_reason varchar(200)`);

    // --------------------------------------------------------------- outbox
    await queryRunner.query(`
      ALTER TABLE service_case.outbox_events
        ADD COLUMN IF NOT EXISTS aggregate_seq bigint,
        ADD COLUMN IF NOT EXISTS correlation_id varchar(64),
        ADD COLUMN IF NOT EXISTS trace_id varchar(64),
        ADD COLUMN IF NOT EXISTS template_version varchar(40),
        ADD COLUMN IF NOT EXISTS delivery_status varchar(30) NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS dead_lettered_at timestamptz,
        ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz`);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_outbox_events_case_order
      ON service_case.outbox_events (case_id, aggregate_seq, created_at)`);

    // ---------------------------------------------------------- new tables
    await queryRunner.query(`
      CREATE TABLE service_case.financial_events (
        event_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        event_seq bigserial NOT NULL,
        dedupe_key varchar(160) NOT NULL UNIQUE,
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        payment_id uuid NOT NULL REFERENCES service_case.payments(payment_id) ON DELETE RESTRICT,
        refund_id uuid REFERENCES service_case.refunds(refund_id) ON DELETE RESTRICT,
        event_type varchar(80) NOT NULL,
        from_status varchar(30),
        to_status varchar(30) NOT NULL,
        amount_minor bigint NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
        currency varchar(8),
        gateway varchar(50),
        transaction_reference varchar(128),
        actor_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        correlation_id varchar(64),
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_financial_events_seq UNIQUE (payment_id, event_seq)
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_financial_events_case ON service_case.financial_events (case_id, event_seq)`,
    );

    await queryRunner.query(`
      CREATE TABLE service_case.gateway_callbacks (
        callback_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        payment_id uuid NOT NULL REFERENCES service_case.payments(payment_id) ON DELETE RESTRICT,
        gateway varchar(50) NOT NULL,
        payment_reference varchar(128) NOT NULL,
        authority varchar(128),
        signature_hash varchar(64),
        payload_hash varchar(64) NOT NULL,
        idempotency_key varchar(160) NOT NULL UNIQUE,
        status varchar(30) NOT NULL DEFAULT 'received',
        received_at timestamptz NOT NULL DEFAULT now(),
        processed_at timestamptz,
        error_code varchar(200),
        financial_event_id uuid REFERENCES service_case.financial_events(event_id) ON DELETE RESTRICT,
        CONSTRAINT CHK_gateway_callback_status CHECK (status IN ('received','processed','duplicate','rejected','failed')),
        CONSTRAINT UQ_gateway_callback_payload UNIQUE (gateway, payment_reference, payload_hash)
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_gateway_callbacks_payment ON service_case.gateway_callbacks (payment_id, received_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE service_case.financial_reconciliation_runs (
        run_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        gateway varchar(50) NOT NULL,
        idempotency_key varchar(160) NOT NULL UNIQUE,
        requested_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        status varchar(30) NOT NULL DEFAULT 'started',
        started_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz,
        findings jsonb NOT NULL DEFAULT '{}'::jsonb,
        error_code varchar(200),
        CONSTRAINT CHK_reconciliation_status CHECK (status IN ('started','completed','failed','noop'))
      )`);

    await queryRunner.query(`
      CREATE TABLE service_case.attachment_scan_events (
        event_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        attachment_id uuid NOT NULL REFERENCES service_case.attachments(attachment_id) ON DELETE RESTRICT,
        from_state varchar(30),
        to_state varchar(30) NOT NULL,
        scanner_name varchar(100),
        result_code varchar(100),
        actor_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_attachment_scan_event_state CHECK (to_state IN ('uploaded','quarantined','scanning','clean','rejected','scan_failed'))
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_attachment_scan_events_attachment ON service_case.attachment_scan_events (attachment_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE service_case.attachment_scan_jobs (
        scan_job_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        attachment_id uuid NOT NULL REFERENCES service_case.attachments(attachment_id) ON DELETE RESTRICT,
        status varchar(30) NOT NULL DEFAULT 'pending',
        attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        max_attempts int,
        lease_expires_at timestamptz,
        dedupe_key varchar(160) NOT NULL UNIQUE,
        last_error_code varchar(200),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_scan_job_status CHECK (status IN ('pending','claimed','clean','rejected','failed','dead'))
      )`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX UQ_attachment_scan_jobs_active
      ON service_case.attachment_scan_jobs (attachment_id)
      WHERE status IN ('pending','claimed')`);
    await queryRunner.query(`
      CREATE INDEX IX_attachment_scan_jobs_pending
      ON service_case.attachment_scan_jobs (status, lease_expires_at, created_at)`);

    await queryRunner.query(`
      CREATE TABLE service_case.case_consent_events (
        event_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        consent_id uuid NOT NULL REFERENCES service_case.case_consents(consent_id) ON DELETE RESTRICT,
        event_type varchar(60) NOT NULL,
        actor_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        purpose varchar(80),
        scopes text[],
        policy_version varchar(40),
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_consent_event_type CHECK (event_type IN ('granted','revoked','expired','superseded','rejected','access_denied'))
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_case_consent_events_consent ON service_case.case_consent_events (consent_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE service_case.outbox_delivery_attempts (
        attempt_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        outbox_id uuid NOT NULL REFERENCES service_case.outbox_events(outbox_id) ON DELETE RESTRICT,
        status varchar(30) NOT NULL,
        provider varchar(50),
        error_code varchar(200),
        latency_ms int,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_outbox_attempt_status CHECK (status IN ('sent','failed','skipped','dead'))
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_outbox_delivery_attempts_outbox ON service_case.outbox_delivery_attempts (outbox_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE service_case.operational_metric_counters (
        metric_key varchar(120) PRIMARY KEY,
        value bigint NOT NULL DEFAULT 0 CHECK (value >= 0),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);

    // ------------------------------------------------- RLS hardening (drop+recreate)
    const tables = (await queryRunner.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'service_case' AND table_type = 'BASE TABLE'`,
    )) as Array<{ table_name: string }>;
    for (const { table_name } of tables) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table_name === 'service_cases' ? 'service_cases_actor_v1' : `${table_name}_case_actor_v1`} ON service_case.${table_name}`,
      );
      await queryRunner.query(
        `ALTER TABLE service_case.${table_name} ENABLE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `ALTER TABLE service_case.${table_name} FORCE ROW LEVEL SECURITY`,
      );
    }
    await queryRunner.query(`
      CREATE POLICY service_cases_actor_v2 ON service_case.service_cases
      FOR ALL USING (
        owner_user_id = ${this.actor}
        OR patient_user_id = ${this.actor}
        OR assigned_provider_user_id = ${this.actor}
        OR ${this.ops}
        OR ${this.adminClause()}
      ) WITH CHECK (
        owner_user_id = ${this.actor}
        OR ${this.ops}
        OR ${this.adminClause()}
      )`);
    for (const { table_name } of tables) {
      if (table_name === 'service_cases') continue;
      const columns = (await queryRunner.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'service_case' AND table_name = $1 AND column_name = 'case_id'`,
        [table_name],
      )) as Array<{ column_name: string }>;
      const hasCaseId = columns.length > 0;
      const predicate = hasCaseId
        ? `EXISTS (
             SELECT 1 FROM service_case.service_cases c
             WHERE c.case_id = service_case.${table_name}.case_id
               AND (c.owner_user_id = ${this.actor}
                    OR c.patient_user_id = ${this.actor}
                    OR c.assigned_provider_user_id = ${this.actor})
           )`
        : 'false';
      await queryRunner.query(`
        CREATE POLICY ${table_name}_case_actor_v2 ON service_case.${table_name}
        FOR ALL USING (
          ${this.ops}
          OR ${this.adminClause()}
          OR ${predicate}
        ) WITH CHECK (
          ${this.ops}
          OR ${this.adminClause()}
          OR ${predicate}
        )`);
    }
    // Pharmacist-domain tables get the same defense-in-depth RLS treatment.
    const providerTables = (await queryRunner.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'pharmacist_services' AND table_type = 'BASE TABLE'`,
    )) as Array<{ table_name: string }>;
    for (const { table_name } of providerTables) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table_name}_provider_v1 ON pharmacist_services.${table_name}`,
      );
      await queryRunner.query(
        `ALTER TABLE pharmacist_services.${table_name} ENABLE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `ALTER TABLE pharmacist_services.${table_name} FORCE ROW LEVEL SECURITY`,
      );
      let predicate = 'false';
      if (table_name === 'provider_profiles') {
        predicate = `user_id = ${this.actor}`;
      } else if (
        table_name === 'credentials' ||
        table_name === 'capabilities' ||
        table_name === 'availability'
      ) {
        predicate = `EXISTS (
          SELECT 1 FROM pharmacist_services.provider_profiles p
          WHERE p.provider_profile_id = pharmacist_services.${table_name}.provider_profile_id
            AND p.user_id = ${this.actor}
        )`;
      } else if (
        table_name === 'assignment_offers' ||
        table_name === 'assignment_attempts'
      ) {
        predicate = `provider_user_id = ${this.actor} OR EXISTS (
          SELECT 1 FROM service_case.service_cases c
          WHERE c.case_id = pharmacist_services.${table_name}.case_id
            AND (c.owner_user_id = ${this.actor}
                 OR c.patient_user_id = ${this.actor}
                 OR c.assigned_provider_user_id = ${this.actor})
        )`;
      }
      await queryRunner.query(`
        CREATE POLICY ${table_name}_provider_v2 ON pharmacist_services.${table_name}
        FOR ALL USING (${this.ops} OR ${this.adminClause()} OR ${predicate})
        WITH CHECK (${this.ops} OR ${this.adminClause()} OR ${predicate})`);
    }

    // Catalog and operational tables are readable by authenticated actors and
    // writable only by an explicit admin permission or the named worker context.
    for (const table of [
      'service_types',
      'service_topics',
      'service_intents',
      'case_form_schemas',
      'pricing_configs',
      'sla_policies',
      'service_policies',
      'operational_metric_counters',
      'financial_reconciliation_runs',
    ]) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table}_catalog_v2 ON service_case.${table}`,
      );
      await queryRunner.query(`
        CREATE POLICY ${table}_catalog_v2 ON service_case.${table}
        FOR ALL USING (
          true
          OR ${this.ops}
          OR ${this.adminClause()}
        ) WITH CHECK (
          ${this.ops}
          OR ${this.adminClause()}
        )`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reverse only THIS migration. The earlier migration retains its own down().
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.operational_metric_counters CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.outbox_delivery_attempts CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.case_consent_events CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.attachment_scan_jobs CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.attachment_scan_events CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.financial_reconciliation_runs CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.gateway_callbacks CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS service_case.financial_events CASCADE`,
    );

    await queryRunner.query(
      `ALTER TABLE service_case.payments DROP CONSTRAINT IF EXISTS CHK_payments_refunded`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.payments DROP CONSTRAINT IF EXISTS CHK_payments_status`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.payments ADD CONSTRAINT CHK_payments_status CHECK (status IN ('initiated','pending_reconciliation','verified','failed','refunded'))`,
    );
    await queryRunner.query(
      `UPDATE service_case.payments SET status = 'verified' WHERE status = 'succeeded'`,
    );
    await queryRunner.query(
      `UPDATE service_case.payments SET status = 'pending_reconciliation' WHERE status = 'reconciliation_required'`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.refunds DROP CONSTRAINT IF EXISTS CHK_refunds_status`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.refunds ADD CONSTRAINT CHK_refunds_status CHECK (status IN ('requested','succeeded','failed'))`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.attachments DROP CONSTRAINT IF EXISTS CHK_attachments_scan_state`,
    );

    const columns: Array<[string, string]> = [
      ['service_types', 'effective_from'],
      ['service_types', 'validation_status'],
      ['service_types', 'schema_version'],
      ['service_topics', 'effective_from'],
      ['service_topics', 'validation_status'],
      ['service_topics', 'schema_version'],
      ['service_intents', 'effective_from'],
      ['service_intents', 'validation_status'],
      ['service_intents', 'schema_version'],
      ['case_form_schemas', 'effective_from'],
      ['case_form_schemas', 'validation_status'],
      ['pricing_configs', 'validation_status'],
      ['pricing_configs', 'schema_version'],
      ['sla_policies', 'effective_from'],
      ['sla_policies', 'validation_status'],
      ['service_policies', 'effective_from'],
      ['service_policies', 'validation_status'],
      ['service_policies', 'schema_version'],
      ['service_cases', 'policy_snapshot'],
      ['service_cases', 'policy_snapshot_version'],
      ['payments', 'policy_snapshot'],
      ['payments', 'expired_at'],
      ['payments', 'reconciliation_due_at'],
      ['payments', 'last_reconciled_at'],
      ['payments', 'refunded_minor'],
      ['payments', 'callback_idempotency_key'],
      ['payments', 'merchant_reference'],
      ['payments', 'gateway_transaction_hash'],
      ['refunds', 'policy_snapshot'],
      ['refunds', 'gateway_callback_id'],
      ['refunds', 'requested_at'],
      ['refunds', 'expires_at'],
      ['attachments', 'scan_state'],
      ['attachments', 'scan_attempts'],
      ['attachments', 'scan_last_error_code'],
      ['attachments', 'scan_started_at'],
      ['attachments', 'scanned_at'],
      ['attachments', 'scanner_name'],
      ['attachments', 'quarantined_at'],
      ['attachments', 'released_at'],
      ['attachments', 'rejected_at'],
      ['attachments', 'scan_policy_version'],
      ['attachments', 'scan_result_digest'],
      ['case_consents', 'consent_text_version'],
      ['case_consents', 'approved_purpose_version'],
      ['case_consents', 'policy_snapshot'],
      ['case_consents', 'source'],
      ['case_consents', 'supersedes_consent_id'],
      ['case_consents', 'revocation_reason'],
      ['outbox_events', 'aggregate_seq'],
      ['outbox_events', 'correlation_id'],
      ['outbox_events', 'trace_id'],
      ['outbox_events', 'template_version'],
      ['outbox_events', 'delivery_status'],
      ['outbox_events', 'dead_lettered_at'],
      ['outbox_events', 'last_attempt_at'],
    ];
    for (const [table, column] of columns) {
      await queryRunner.query(
        `ALTER TABLE service_case.${table} DROP COLUMN IF EXISTS ${column} CASCADE`,
      );
    }
    const providerTablesDown = (await queryRunner.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'pharmacist_services' AND table_type = 'BASE TABLE'`,
    )) as Array<{ table_name: string }>;
    for (const { table_name } of providerTablesDown) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table_name}_provider_v2 ON pharmacist_services.${table_name}`,
      );
      await queryRunner.query(
        `ALTER TABLE pharmacist_services.${table_name} NO FORCE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `ALTER TABLE pharmacist_services.${table_name} DISABLE ROW LEVEL SECURITY`,
      );
    }

    // Restore v1 policies from migration 1799900002000.
    const tables = (await queryRunner.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'service_case' AND table_type = 'BASE TABLE'`,
    )) as Array<{ table_name: string }>;
    for (const { table_name } of tables) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table_name}_case_actor_v2 ON service_case.${table_name}`,
      );
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table_name}_catalog_v2 ON service_case.${table_name}`,
      );
      await queryRunner.query(
        `DROP POLICY IF EXISTS service_cases_actor_v2 ON service_case.${table_name}`,
      );
    }
    await queryRunner.query(`
      CREATE POLICY service_cases_actor_v1 ON service_case.service_cases
      FOR ALL USING (
        owner_user_id = ${this.actor} OR patient_user_id = ${this.actor}
        OR assigned_provider_user_id = ${this.actor} OR ${this.ops}
      ) WITH CHECK (owner_user_id = ${this.actor} OR ${this.ops})`);
    for (const { table_name } of tables) {
      if (table_name === 'service_cases') continue;
      const hasCase = (await queryRunner.query(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema='service_case' AND table_name=$1 AND column_name='case_id'
         ) AS exists`,
        [table_name],
      )) as Array<{ exists: boolean }>;
      if (!hasCase[0]?.exists) continue;
      await queryRunner.query(`
        CREATE POLICY ${table_name}_case_actor_v1 ON service_case.${table_name}
        FOR ALL USING (
          ${this.ops} OR EXISTS (
            SELECT 1 FROM service_case.service_cases c
            WHERE c.case_id = service_case.${table_name}.case_id
              AND (c.owner_user_id = ${this.actor} OR c.patient_user_id = ${this.actor}
                   OR c.assigned_provider_user_id = ${this.actor})
          )
        ) WITH CHECK (
          ${this.ops} OR EXISTS (
            SELECT 1 FROM service_case.service_cases c
            WHERE c.case_id = service_case.${table_name}.case_id
              AND (c.owner_user_id = ${this.actor} OR c.patient_user_id = ${this.actor}
                   OR c.assigned_provider_user_id = ${this.actor})
          )
        )`);
    }
  }
}
