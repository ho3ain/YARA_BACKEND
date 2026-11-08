import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Launch-readiness convergence (2026-11).
 *
 * Adds ONLY the schema needed to make blocked decisions MANAGED and
 * fail-closed, without inventing any owner/legal/provider value:
 *  - durable wallet-hold architecture (K03, no hold is created until approved);
 *  - lifecycle notification templates + delivery state (K24, no template seeded);
 *  - explicit integration register (K17-K22, K19, K25, all BLOCKED);
 *  - backup/restore drill evidence (Gate 7);
 *  - appeal/report workflow columns (P20/P22, no auto-suspension);
 *  - refund audit/idempotency columns;
 *  - a DB-level UNIQUE acceptance guarantee (P08);
 *  - product-approval columns for the topic/intent catalog (K04).
 *
 * All RLS policies use the existing allow-listed service identities. No
 * anonymous, cross-patient or public access is introduced.
 */
export class LaunchReadiness1799900002005 implements MigrationInterface {
  public readonly name = 'LaunchReadiness1799900002005';

  private readonly lifecycle = 'consultation_lifecycle';
  private readonly commerce = 'consultation_commerce';
  private readonly lifecycleOps =
    "NULLIF(current_setting('app.rls_service', true), '') = 'consultation-lifecycle-ops'";
  private readonly pharmacistOps =
    "NULLIF(current_setting('app.rls_service', true), '') = 'pharmacist-ops'";
  private readonly commerceOps =
    "NULLIF(current_setting('app.rls_service', true), '') = 'consultation-commerce-ops'";
  private readonly admin =
    "(NULLIF(current_setting('app.rls_actor_role', true), '') IN ('admin','super_admin') AND position('consultation.commerce.manage' in coalesce(current_setting('app.rls_permissions', true), '')) > 0)";

  private policy(table: string, schema: string, extra = ''): string {
    return `CREATE POLICY ${table}_launch_v1 ON ${schema}.${table}
      FOR ALL USING (${this.lifecycleOps} OR ${this.pharmacistOps}
        OR ${this.commerceOps} OR ${this.admin}${extra})
      WITH CHECK (${this.lifecycleOps} OR ${this.pharmacistOps}
        OR ${this.commerceOps} OR ${this.admin}${extra})`;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ------------------------------------------------------------- K03 holds
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${this.commerce}.wallet_holds (
        hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        case_id uuid NOT NULL,
        method varchar(30) NOT NULL,
        amount_minor bigint NOT NULL DEFAULT 0,
        status varchar(30) NOT NULL DEFAULT 'policy_pending',
        policy_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
        reason_code varchar(80) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        released_at timestamptz,
        CONSTRAINT uq_wallet_holds_case UNIQUE (case_id),
        CONSTRAINT chk_wallet_holds_status CHECK (status IN
          ('policy_pending','held','released','consumed','cancelled'))
      )`);
    await queryRunner.query(
      `ALTER TABLE ${this.commerce}.wallet_holds ENABLE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `ALTER TABLE ${this.commerce}.wallet_holds FORCE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(this.policy('wallet_holds', this.commerce));

    // ------------------------------------------- K24 notification templates
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${this.lifecycle}.notification_templates (
        template_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type varchar(80) NOT NULL,
        locale varchar(12) NOT NULL DEFAULT 'fa-IR',
        subject_fa text NOT NULL,
        body_fa text NOT NULL,
        approval_status varchar(30) NOT NULL DEFAULT 'awaiting_product_approval',
        version int NOT NULL DEFAULT 1,
        created_by uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        approved_by uuid,
        approved_at timestamptz,
        CONSTRAINT uq_notification_templates_event UNIQUE (event_type, locale, version),
        CONSTRAINT chk_notification_templates_status CHECK (approval_status IN
          ('awaiting_product_approval','product_approved','rejected'))
      )`);
    await queryRunner.query(
      `ALTER TABLE ${this.lifecycle}.notification_templates ENABLE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `ALTER TABLE ${this.lifecycle}.notification_templates FORCE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      this.policy('notification_templates', this.lifecycle),
    );

    await queryRunner.query(`
      ALTER TABLE ${this.lifecycle}.lifecycle_notices
        ADD COLUMN IF NOT EXISTS delivery_status varchar(30) NOT NULL DEFAULT 'not_dispatched',
        ADD COLUMN IF NOT EXISTS notification_id uuid,
        ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS last_error_code varchar(80),
        ADD COLUMN IF NOT EXISTS dispatched_at timestamptz`);
    await queryRunner.query(`
      ALTER TABLE ${this.lifecycle}.lifecycle_notices
        DROP CONSTRAINT IF EXISTS chk_lifecycle_notices_status`);
    await queryRunner.query(`
      ALTER TABLE ${this.lifecycle}.lifecycle_notices
        ADD CONSTRAINT chk_lifecycle_notices_status CHECK (status IN
          ('pending_template_approval','approved','sent','suppressed',
           'dispatched_in_app','dead_letter'))
      `);

    // ------------------------------------------------- external integrations
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${this.lifecycle}.integrations (
        integration_key varchar(80) PRIMARY KEY,
        category varchar(40) NOT NULL,
        provider varchar(80),
        status varchar(30) NOT NULL DEFAULT 'blocked',
        decision_key varchar(80),
        reason text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_integrations_status CHECK (status IN
          ('blocked','not_configured','active'))
      )`);
    await queryRunner.query(
      `ALTER TABLE ${this.lifecycle}.integrations ENABLE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `ALTER TABLE ${this.lifecycle}.integrations FORCE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(this.policy('integrations', this.lifecycle));

    const integrations: Array<[string, string, string, string | null, string]> =
      [
        [
          'psp_provider',
          'provider',
          'psp_provider',
          null,
          'PSP not selected; no simulated payment',
        ],
        [
          'callback_signature',
          'provider',
          'callback_signature',
          null,
          'PSP callback contract not approved',
        ],
        [
          'push_provider',
          'provider',
          'notification_templates_locale',
          null,
          'No Push provider integration',
        ],
        [
          'sms_provider',
          'provider',
          'notification_templates_locale',
          null,
          'No SMS gateway integration',
        ],
        [
          'malware_scanner',
          'provider',
          'malware_scanner_vendor',
          null,
          'Scanner adapter is fail-closed',
        ],
        [
          'monitoring_stack',
          'operations',
          'monitoring_stack',
          null,
          'Monitoring stack not selected',
        ],
        [
          'alert_thresholds',
          'operations',
          'alert_thresholds',
          null,
          'Thresholds not approved',
        ],
        [
          'on_call_owner',
          'operations',
          'on_call_owner',
          null,
          'On-call owner not assigned',
        ],
        [
          'consent_legal_text',
          'legal',
          'consent_legal_text',
          null,
          'Legal wording not approved',
        ],
        [
          'notification_templates',
          'product',
          'notification_templates_locale',
          null,
          'Templates/locale not approved',
        ],
        [
          'staging_production',
          'release',
          'staging_production_authorization',
          null,
          'No release authorization',
        ],
      ];
    for (const [key, category, decisionKey, provider, reason] of integrations) {
      await queryRunner.query(
        `INSERT INTO ${this.lifecycle}.integrations
           (integration_key, category, provider, status, decision_key, reason)
         VALUES ($1, $2, $3, 'blocked', $4, $5)
         ON CONFLICT (integration_key) DO UPDATE SET
           status='blocked', decision_key=EXCLUDED.decision_key,
           reason=EXCLUDED.reason, updated_at=now()`,
        [key, category, provider, decisionKey, reason],
      );
    }

    // --------------------------------------------------- backup/restore drill
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${this.lifecycle}.backup_drills (
        drill_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        source_database varchar(120) NOT NULL,
        target_database varchar(120) NOT NULL,
        method varchar(80) NOT NULL,
        result varchar(30) NOT NULL,
        row_count_before bigint,
        row_count_after bigint,
        rpo_minutes numeric(10,2),
        rto_minutes numeric(10,2),
        evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
        performed_by uuid NOT NULL,
        performed_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_backup_drills_result CHECK (result IN
          ('pass','fail','not_performed'))
      )`);
    await queryRunner.query(
      `ALTER TABLE ${this.lifecycle}.backup_drills ENABLE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `ALTER TABLE ${this.lifecycle}.backup_drills FORCE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(this.policy('backup_drills', this.lifecycle));

    // ---------------------------------------------------------- appeal/report
    await queryRunner.query(`
      ALTER TABLE ${this.lifecycle}.appeals
        ADD COLUMN IF NOT EXISTS workflow_status varchar(30) NOT NULL DEFAULT 'submitted',
        ADD COLUMN IF NOT EXISTS criteria_version varchar(40),
        ADD COLUMN IF NOT EXISTS reviewer_role varchar(40),
        ADD COLUMN IF NOT EXISTS patient_visible_reason_encrypted text,
        ADD COLUMN IF NOT EXISTS support_ticket_id uuid,
        ADD COLUMN IF NOT EXISTS closed_at timestamptz`);
    await queryRunner.query(`
      ALTER TABLE ${this.lifecycle}.reports
        ADD COLUMN IF NOT EXISTS reported_message_encrypted text,
        ADD COLUMN IF NOT EXISTS action_taken varchar(40),
        ADD COLUMN IF NOT EXISTS reviewer_user_id uuid,
        ADD COLUMN IF NOT EXISTS support_ticket_id uuid,
        ADD COLUMN IF NOT EXISTS resolved_at timestamptz`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${this.lifecycle}.report_actions (
        action_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        report_id uuid NOT NULL,
        target_user_id uuid NOT NULL,
        action_type varchar(40) NOT NULL,
        reason_code varchar(80) NOT NULL,
        created_by uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz,
        CONSTRAINT chk_report_actions_type CHECK (action_type IN
          ('no_action','warning','temporary_restriction','suspension'))
      )`);
    await queryRunner.query(
      `ALTER TABLE ${this.lifecycle}.report_actions ENABLE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `ALTER TABLE ${this.lifecycle}.report_actions FORCE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(this.policy('report_actions', this.lifecycle));

    // ------------------------------------------- Pro quota refund / settlement
    await queryRunner.query(`
      ALTER TABLE ${this.commerce}.quota_consumptions
        ADD COLUMN IF NOT EXISTS restored_at timestamptz`);
    await queryRunner.query(`
      ALTER TABLE ${this.commerce}.provider_earnings
        ADD COLUMN IF NOT EXISTS settlement_run_id uuid,
        ADD COLUMN IF NOT EXISTS paid_at timestamptz`);
    await queryRunner.query(`
      ALTER TABLE ${this.commerce}.settlement_runs
        ADD COLUMN IF NOT EXISTS payment_document varchar(160),
        ADD COLUMN IF NOT EXISTS tracking_number varchar(160),
        ADD COLUMN IF NOT EXISTS approved_by uuid,
        ADD COLUMN IF NOT EXISTS approved_at timestamptz`);

    // ------------------------------------------------------------- refund audit
    await queryRunner.query(`
      ALTER TABLE ${this.commerce}.consultation_refunds
        ADD COLUMN IF NOT EXISTS reason_code varchar(80),
        ADD COLUMN IF NOT EXISTS actor_user_id uuid,
        ADD COLUMN IF NOT EXISTS order_snapshot jsonb,
        ADD COLUMN IF NOT EXISTS case_id_snapshot uuid`);

    // ------------------------------------------------- P08 unique acceptance
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_assignment_offers_accepted_case
        ON pharmacist_services.assignment_offers (case_id)
        WHERE status = 'accepted'`);

    // ---------------------------------------------------- K04 catalog approval
    for (const table of ['service_topics', 'service_intents']) {
      await queryRunner.query(`
        ALTER TABLE service_case.${table}
          ADD COLUMN IF NOT EXISTS product_approved_at timestamptz,
          ADD COLUMN IF NOT EXISTS product_approved_by uuid`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['service_topics', 'service_intents']) {
      await queryRunner.query(
        `ALTER TABLE service_case.${table}
           DROP COLUMN IF EXISTS product_approved_at,
           DROP COLUMN IF EXISTS product_approved_by`,
      );
    }
    await queryRunner.query(
      `DROP INDEX IF EXISTS pharmacist_services.uq_assignment_offers_accepted_case`,
    );
    for (const column of ['settlement_run_id', 'paid_at']) {
      await queryRunner.query(
        `ALTER TABLE ${this.commerce}.provider_earnings DROP COLUMN IF EXISTS ${column}`,
      );
    }
    for (const column of [
      'payment_document',
      'tracking_number',
      'approved_by',
      'approved_at',
    ]) {
      await queryRunner.query(
        `ALTER TABLE ${this.commerce}.settlement_runs DROP COLUMN IF EXISTS ${column}`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE ${this.commerce}.quota_consumptions DROP COLUMN IF EXISTS restored_at`,
    );
    for (const [table, column] of [
      ['consultation_refunds', 'reason_code'],
      ['consultation_refunds', 'actor_user_id'],
      ['consultation_refunds', 'order_snapshot'],
      ['consultation_refunds', 'case_id_snapshot'],
    ] as Array<[string, string]>) {
      await queryRunner.query(
        `ALTER TABLE ${this.commerce}.${table} DROP COLUMN IF EXISTS ${column}`,
      );
    }
    await queryRunner.query(
      `DROP TABLE IF EXISTS ${this.lifecycle}.report_actions CASCADE`,
    );
    for (const column of [
      'reported_message_encrypted',
      'action_taken',
      'reviewer_user_id',
      'support_ticket_id',
      'resolved_at',
    ]) {
      await queryRunner.query(
        `ALTER TABLE ${this.lifecycle}.reports DROP COLUMN IF EXISTS ${column}`,
      );
    }
    for (const column of [
      'workflow_status',
      'criteria_version',
      'reviewer_role',
      'patient_visible_reason_encrypted',
      'support_ticket_id',
      'closed_at',
    ]) {
      await queryRunner.query(
        `ALTER TABLE ${this.lifecycle}.appeals DROP COLUMN IF EXISTS ${column}`,
      );
    }
    await queryRunner.query(
      `DROP TABLE IF EXISTS ${this.lifecycle}.backup_drills CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS ${this.lifecycle}.integrations CASCADE`,
    );
    await queryRunner.query(`
      ALTER TABLE ${this.lifecycle}.lifecycle_notices
        DROP CONSTRAINT IF EXISTS chk_lifecycle_notices_status`);
    await queryRunner.query(`
      ALTER TABLE ${this.lifecycle}.lifecycle_notices
        ADD CONSTRAINT chk_lifecycle_notices_status CHECK (status IN
          ('pending_template_approval','approved','sent','suppressed'))`);
    for (const column of [
      'delivery_status',
      'notification_id',
      'attempts',
      'last_error_code',
      'dispatched_at',
    ]) {
      await queryRunner.query(
        `ALTER TABLE ${this.lifecycle}.lifecycle_notices DROP COLUMN IF EXISTS ${column}`,
      );
    }
    await queryRunner.query(
      `DROP TABLE IF EXISTS ${this.lifecycle}.notification_templates CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS ${this.commerce}.wallet_holds CASCADE`,
    );
  }
}
