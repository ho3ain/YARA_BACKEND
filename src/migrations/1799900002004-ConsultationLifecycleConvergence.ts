import { MigrationInterface, QueryRunner } from 'typeorm';

import {
  COMMERCE_POLICY_KEYS,
  CONVERGED_POLICY_V2,
  DOCTOR_SERVICE_TYPE_DESCRIPTOR,
  LIFECYCLE_DEFAULTS,
  LIFECYCLE_SCHEMA,
  SYSTEM_ACTOR,
  hashConfig,
} from '../modules/consultation-commerce/constants';

/**
 * Consolidated owner document (2026-11-07) — ADDITIVE convergence.
 *
 * Installs version-2 ACTIVE commerce policies with the new owner decisions,
 * adds the consultation_lifecycle schema, the decided timing/quality fields,
 * structured end reasons, appeals, 4-axis surveys, inappropriate-behaviour
 * reports and the 14/28 + 72h settlement model. The doctor service type is
 * STRUCTURE-READY but remains inactive and fail-closed.
 *
 * No legal/medical wording, PSP, scanner, provider/platform share, gift credit
 * value, topic catalogue or notification template is invented. Section-16 open
 * items stay null / admin-configurable.
 */
export class ConsultationLifecycleConvergence1799900002004 implements MigrationInterface {
  name = 'ConsultationLifecycleConvergence1799900002004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS ${LIFECYCLE_SCHEMA}`);

    // ------------------------------------------------------------------ policies
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${LIFECYCLE_SCHEMA}.lifecycle_policies (
        policy_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        key varchar(60) NOT NULL,
        version int NOT NULL,
        config jsonb NOT NULL,
        active boolean NOT NULL DEFAULT true,
        validation_status varchar(40) NOT NULL DEFAULT 'validated',
        approval_status varchar(40) NOT NULL DEFAULT 'owner_frozen',
        effective_from timestamptz NOT NULL DEFAULT now(),
        config_hash varchar(64) NOT NULL,
        change_reason varchar(160) NOT NULL,
        changed_by uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_lifecycle_policies_key_version UNIQUE (key, version)
      )
    `);
    await queryRunner.query(
      `INSERT INTO ${LIFECYCLE_SCHEMA}.lifecycle_policies
         (key, version, config, active, validation_status, approval_status,
          effective_from, config_hash, change_reason, changed_by)
       VALUES ('lifecycle', 1, $1::jsonb, true, 'validated', 'owner_frozen',
          now(), $2, 'consolidated_owner_document_2026_11_07', $3)
       ON CONFLICT (key, version) DO UPDATE SET
         config=EXCLUDED.config, active=true,
         validation_status='validated', approval_status='owner_frozen',
         effective_from=now(), config_hash=EXCLUDED.config_hash,
         change_reason=EXCLUDED.change_reason`,
      [LIFECYCLE_DEFAULTS, hashConfig(LIFECYCLE_DEFAULTS), SYSTEM_ACTOR],
    );

    // Version-2 active commerce policies replace the contradictory version-1
    // values at runtime while preserving immutable history.
    for (const key of COMMERCE_POLICY_KEYS) {
      const config = CONVERGED_POLICY_V2[key];
      await queryRunner.query(
        `UPDATE consultation_commerce.commerce_policies
            SET active=false
          WHERE key=$1 AND version=1 AND active=true`,
        [key],
      );
      await queryRunner.query(
        `INSERT INTO consultation_commerce.commerce_policies
           (policy_id, key, version, config, validation_status, approval_status,
            effective_from, config_hash, change_reason, changed_by, active, created_at)
         VALUES (gen_random_uuid(), $1, 2, $2::jsonb, 'validated', 'owner_frozen',
            now(), $3, 'consolidated_owner_document_2026_11_07', $4, true, now())
         ON CONFLICT (key, version) DO UPDATE SET
           config=EXCLUDED.config, active=true,
           validation_status='validated', approval_status='owner_frozen',
           effective_from=now(), config_hash=EXCLUDED.config_hash,
           change_reason=EXCLUDED.change_reason`,
        [key, config, hashConfig(config), SYSTEM_ACTOR],
      );
    }

    // ------------------------------------------------- decided service catalog
    const [pharmacistType] = (await queryRunner.query(
      `SELECT service_type_id FROM service_case.service_types
        WHERE domain='pharmacist_services' AND key='text_consultation' AND active=true
        ORDER BY version DESC LIMIT 1`,
    )) as Array<{ service_type_id: string }>;
    if (pharmacistType) {
      await queryRunner.query(
        `UPDATE service_case.sla_policies SET active=false
          WHERE service_type_id=$1::uuid AND priority='standard' AND active=true`,
        [pharmacistType.service_type_id],
      );
      await queryRunner.query(
        `INSERT INTO service_case.sla_policies
           (sla_policy_id, service_type_id, priority, version,
            acceptance_due_minutes, first_response_due_minutes,
            final_answer_due_minutes, patient_reply_due_minutes,
            warning_minutes, active, effective_from, validation_status,
            approval_status, created_at)
         VALUES (gen_random_uuid(), $1::uuid, 'standard', 1, 30, 15, 1440, 1440,
            60, true, now(), 'validated', 'engineering_validated', now())
         ON CONFLICT (service_type_id, priority, version) DO UPDATE SET
           acceptance_due_minutes=EXCLUDED.acceptance_due_minutes,
           first_response_due_minutes=EXCLUDED.first_response_due_minutes,
           final_answer_due_minutes=EXCLUDED.final_answer_due_minutes,
           patient_reply_due_minutes=EXCLUDED.patient_reply_due_minutes,
           warning_minutes=EXCLUDED.warning_minutes,
           active=true, effective_from=now(),
           validation_status='validated', approval_status='engineering_validated'`,
        [pharmacistType.service_type_id],
      );
    }

    await queryRunner.query(
      `UPDATE service_case.service_policies SET active=false
        WHERE domain='pharmacist_services' AND key='safety' AND active=true`,
    );
    await queryRunner.query(
      `INSERT INTO service_case.service_policies
         (policy_id, domain, key, version, config, active, effective_from,
          validation_status, schema_version, approval_status, created_at)
       VALUES (gen_random_uuid(), 'pharmacist_services', 'safety', 1,
         $1::jsonb, true, now(), 'validated', 1, 'engineering_validated', now())
       ON CONFLICT (domain, key, version) DO UPDATE SET
         config=EXCLUDED.config, active=true, effective_from=now(),
         validation_status='validated', approval_status='engineering_validated'`,
      [
        {
          policy_version: 'owner_frozen_2026_11_07',
          // Technical status codes, NOT legal/medical wording.
          notice_templates: {
            scope_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
            emergency_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
            consultation_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
          },
          emergency_topic_keys: [],
          allowed_referral_domains: [],
          legal_approval_pending: true,
          emergency_detection_rules_pending: true,
        },
      ],
    );

    await queryRunner.query(
      `UPDATE service_case.service_policies SET active=false
        WHERE domain='pharmacist_services' AND key='assignment' AND active=true`,
    );
    await queryRunner.query(
      `INSERT INTO service_case.service_policies
         (policy_id, domain, key, version, config, active, effective_from,
          validation_status, schema_version, approval_status, created_at)
       VALUES (gen_random_uuid(), 'pharmacist_services', 'assignment', 1,
         $1::jsonb, true, now(), 'validated', 1, 'engineering_validated', now())
       ON CONFLICT (domain, key, version) DO UPDATE SET
         config=EXCLUDED.config, active=true, effective_from=now(),
         validation_status='validated', approval_status='engineering_validated'`,
      [
        {
          timezone: 'Asia/Tehran',
          offer_ttl_minutes: 30,
          topic_match_weight: 1,
          intent_match_weight: 1,
          load_balance_weight: 1,
          availability_weight: 1,
          priority_weights: {},
          concurrent_chat_limit_unapproved: true,
        },
      ],
    );

    await queryRunner.query(
      `INSERT INTO service_case.service_types
         (service_type_id, domain, key, name_fa, version, active,
          form_schema_id, created_at, updated_at, effective_from,
          validation_status, schema_version, approval_status)
       VALUES (gen_random_uuid(), 'medical_services', $1, 'مشاوره متنی پزشک', 1,
         false, NULL, now(), now(), NULL, 'pending', 1, 'awaiting_product_approval')
       ON CONFLICT (domain, key, version) DO UPDATE SET
         active=false, name_fa=EXCLUDED.name_fa,
         approval_status='awaiting_product_approval',
         validation_status='pending', updated_at=now()`,
      [DOCTOR_SERVICE_TYPE_DESCRIPTOR.key],
    );

    // ------------------------------------------------------- case lifecycle columns
    const caseColumns: Array<[string, string]> = [
      ['chat_started_at', 'timestamptz'],
      ['chat_expires_at', 'timestamptz'],
      ['closed_at', 'timestamptz'],
      ['close_reason_code', 'varchar(40)'],
      ['close_reason_note', 'text'],
      ['end_requested_at', 'timestamptz'],
      ['end_requested_by', 'uuid'],
      ['end_confirmed_at', 'timestamptz'],
      ['appeal_deadline_at', 'timestamptz'],
      ['access_expires_at', 'timestamptz'],
      ['response_cycle_started_at', 'timestamptz'],
      ['response_cycle_due_at', 'timestamptz'],
      ['last_patient_message_at', 'timestamptz'],
      ['last_provider_response_at', 'timestamptz'],
      ['acceptance_expired_at', 'timestamptz'],
      ['auto_closed', 'boolean NOT NULL DEFAULT false'],
    ];
    for (const [column, definition] of caseColumns) {
      await queryRunner.query(
        `ALTER TABLE service_case.service_cases
          ADD COLUMN IF NOT EXISTS ${column} ${definition}`,
      );
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_service_cases_close_reason') THEN
          ALTER TABLE service_case.service_cases ADD CONSTRAINT chk_service_cases_close_reason
          CHECK (close_reason_code IS NULL OR close_reason_code IN
            ('ANSWERED','IN_PERSON_VISIT','OUT_OF_SCOPE','REFERRED_SPECIALIST',
             'MORE_EXAMINATION','PATIENT_INACTIVE','OTHER'));
        END IF;
      END $$;
    `);

    // -------------------------------------------------------------- earning columns
    const earningColumns: Array<[string, string]> = [
      ['appeal_deadline_at', 'timestamptz'],
      ['settlement_eligible_at', 'timestamptz'],
      ['settlement_date', 'timestamptz'],
      ['payment_status', "varchar(20) NOT NULL DEFAULT 'blocked'"],
      ['hold_reason', 'varchar(80)'],
      ['closed_at', 'timestamptz'],
    ];
    for (const [column, definition] of earningColumns) {
      await queryRunner.query(
        `ALTER TABLE consultation_commerce.provider_earnings
          ADD COLUMN IF NOT EXISTS ${column} ${definition}`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE consultation_commerce.settlement_runs
        ADD COLUMN IF NOT EXISTS scheduled_for timestamptz`,
    );
    await queryRunner.query(
      `ALTER TABLE consultation_commerce.settlement_runs
        ADD COLUMN IF NOT EXISTS appeal_hold_until timestamptz`,
    );

    // ------------------------------------------------------------ quality tables
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${LIFECYCLE_SCHEMA}.end_requests (
        end_request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id uuid NOT NULL,
        provider_user_id uuid NOT NULL,
        reason_code varchar(40) NOT NULL,
        note_encrypted text,
        status varchar(20) NOT NULL DEFAULT 'pending',
        patient_response varchar(20),
        responded_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_end_requests_reason CHECK (reason_code IN
          ('ANSWERED','IN_PERSON_VISIT','OUT_OF_SCOPE','REFERRED_SPECIALIST',
           'MORE_EXAMINATION','PATIENT_INACTIVE','OTHER'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_end_requests_active_case
      ON ${LIFECYCLE_SCHEMA}.end_requests (case_id) WHERE status='pending'
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${LIFECYCLE_SCHEMA}.appeals (
        appeal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id uuid NOT NULL,
        patient_user_id uuid NOT NULL,
        reason_code varchar(40) NOT NULL,
        free_text_encrypted text,
        status varchar(20) NOT NULL DEFAULT 'open',
        outcome varchar(30),
        reviewer_user_id uuid,
        review_notes_encrypted text,
        reviewed_at timestamptz,
        support_ticket_id uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_appeals_case UNIQUE (case_id),
        CONSTRAINT chk_appeals_reason CHECK (reason_code IN
          ('NO_RESPONSE_IN_TIME','INCOMPLETE_OR_UNCLEAR_ANSWER','IRRELEVANT_ANSWER',
           'INAPPROPRIATE_BEHAVIOR','UNANSWERED_QUESTIONS',
           'SCIENTIFICALLY_INCORRECT','OTHER')),
        CONSTRAINT chk_appeals_outcome CHECK (outcome IS NULL OR outcome IN
          ('CONFIRMED_FULL','CONFIRMED_PARTIAL','REJECTED','NEEDS_MORE_INFO'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${LIFECYCLE_SCHEMA}.surveys (
        survey_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id uuid NOT NULL,
        patient_user_id uuid NOT NULL,
        overall_rating int NOT NULL,
        response_speed_rating int NOT NULL,
        behavior_rating int NOT NULL,
        usefulness_rating int NOT NULL,
        comment_encrypted text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_surveys_case_patient UNIQUE (case_id, patient_user_id),
        CONSTRAINT chk_surveys_ratings CHECK (
          overall_rating BETWEEN 1 AND 5 AND
          response_speed_rating BETWEEN 1 AND 5 AND
          behavior_rating BETWEEN 1 AND 5 AND
          usefulness_rating BETWEEN 1 AND 5)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${LIFECYCLE_SCHEMA}.reports (
        report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id uuid NOT NULL,
        reporter_user_id uuid NOT NULL,
        reporter_role varchar(20) NOT NULL,
        reported_user_id uuid NOT NULL,
        reason_code varchar(40) NOT NULL,
        message_id uuid,
        free_text_encrypted text,
        status varchar(20) NOT NULL DEFAULT 'open',
        resolution varchar(30),
        reviewer_user_id uuid,
        resolved_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_reports_reason CHECK (reason_code IN
          ('INSULT_OR_DISRESPECT','ADVERTISING_OR_SPAM','IRRELEVANT_OR_HARASSMENT',
           'INAPPROPRIATE_INFORMATION','THREAT_OR_ABUSE','OTHER')),
        CONSTRAINT chk_reports_resolution CHECK (resolution IS NULL OR resolution IN
          ('NO_ACTION','WARNING','TEMPORARY_RESTRICTION','SUSPENSION'))
      )
    `);

    // Notification templates/locale are still OPEN. Lifecycle notices are
    // recorded as pending approval, NEVER as a fabricated sent notification or
    // an outbox event that an unapproved template worker would try to deliver.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${LIFECYCLE_SCHEMA}.lifecycle_notices (
        notice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id uuid NOT NULL,
        recipient_user_id uuid NOT NULL,
        event_type varchar(80) NOT NULL,
        status varchar(30) NOT NULL DEFAULT 'pending_template_approval',
        dedupe_key varchar(128) NOT NULL,
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_lifecycle_notices_dedupe UNIQUE (dedupe_key),
        CONSTRAINT chk_lifecycle_notices_status CHECK (status IN
          ('pending_template_approval','approved','sent','suppressed'))
      )
    `);

    // RLS: actor-owner or named lifecycle/pharmacist ops. No anonymous read.
    const lifecycleTables = [
      'lifecycle_policies',
      'end_requests',
      'appeals',
      'surveys',
      'reports',
      'lifecycle_notices',
    ];
    for (const table of lifecycleTables) {
      await queryRunner.query(
        `ALTER TABLE ${LIFECYCLE_SCHEMA}.${table} ENABLE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `ALTER TABLE ${LIFECYCLE_SCHEMA}.${table} FORCE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table}_lifecycle_v1 ON ${LIFECYCLE_SCHEMA}.${table}`,
      );
      const ownerPredicate =
        table === 'lifecycle_policies'
          ? `NULLIF(current_setting('app.user_id', true), '') IS NOT NULL`
          : table === 'lifecycle_notices'
            ? `recipient_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid`
            : table === 'end_requests'
              ? `provider_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid`
              : table === 'appeals' || table === 'surveys'
                ? `patient_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid`
                : `reporter_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid OR reported_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid`;
      await queryRunner.query(`
        CREATE POLICY ${table}_lifecycle_v1 ON ${LIFECYCLE_SCHEMA}.${table}
        FOR ALL USING (
          ${ownerPredicate}
          OR NULLIF(current_setting('app.rls_service', true), '') IN
             ('consultation-lifecycle-ops','pharmacist-ops','consultation-commerce-ops')
          OR (NULLIF(current_setting('app.rls_actor_role', true), '') IN ('admin','super_admin')
              AND position('consultation.commerce.manage' in coalesce(current_setting('app.rls_permissions', true), '')) > 0)
        ) WITH CHECK (
          ${ownerPredicate}
          OR NULLIF(current_setting('app.rls_service', true), '') IN
             ('consultation-lifecycle-ops','pharmacist-ops','consultation-commerce-ops')
          OR (NULLIF(current_setting('app.rls_actor_role', true), '') IN ('admin','super_admin')
              AND position('consultation.commerce.manage' in coalesce(current_setting('app.rls_permissions', true), '')) > 0)
        )
      `);
    }

    // ------------------------------------------------------- service-context writes
    // The lifecycle scheduler uses its own named system identity. Existing
    // version-1 policies accept only pharmacist-ops / consultation-commerce-ops,
    // so additive permissive policies are required; no policy is widened for
    // anonymous or cross-patient access.
    const lifecycleOps = `NULLIF(current_setting('app.rls_service', true), '') = 'consultation-lifecycle-ops'`;
    await queryRunner.query(
      `DROP POLICY IF EXISTS service_cases_lifecycle_v2 ON service_case.service_cases`,
    );
    await queryRunner.query(
      `CREATE POLICY service_cases_lifecycle_v2 ON service_case.service_cases
         FOR ALL USING (${lifecycleOps}) WITH CHECK (${lifecycleOps})`,
    );
    await queryRunner.query(
      `DROP POLICY IF EXISTS outbox_events_lifecycle_v2 ON service_case.outbox_events`,
    );
    await queryRunner.query(
      `CREATE POLICY outbox_events_lifecycle_v2 ON service_case.outbox_events
         FOR ALL USING (${lifecycleOps}) WITH CHECK (${lifecycleOps})`,
    );
    // The state machine writes audit/timeline/metric rows in the SAME
    // transaction; those child tables also need the named lifecycle identity.
    const serviceCaseTables = [
      'workflow_transitions',
      'case_timeline',
      'outbox_delivery_attempts',
      'operational_metric_counters',
    ];
    for (const table of serviceCaseTables) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table}_lifecycle_v2 ON service_case.${table}`,
      );
      await queryRunner.query(
        `CREATE POLICY ${table}_lifecycle_v2 ON service_case.${table}
           FOR ALL USING (${lifecycleOps}) WITH CHECK (${lifecycleOps})`,
      );
    }
    const commerceTables = [
      'commerce_policies',
      'commerce_policy_changes',
      'user_wallets',
      'wallet_ledger_entries',
      'free_trial_quotas',
      'trial_consumptions',
      'trial_allocations',
      'pro_plans',
      'user_subscriptions',
      'quota_consumptions',
      'consultation_orders',
      'provider_wallets',
      'provider_earnings',
      'settlement_runs',
      'consultation_refunds',
      'medical_file_grants',
      'operations_incidents',
      'incident_actions',
      'admin_action_logs',
    ];
    for (const table of commerceTables) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table}_lifecycle_v2 ON consultation_commerce.${table}`,
      );
      await queryRunner.query(
        `CREATE POLICY ${table}_lifecycle_v2 ON consultation_commerce.${table}
           FOR ALL USING (${lifecycleOps}) WITH CHECK (${lifecycleOps})`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Launch-readiness: Down removes ONLY objects owned by THIS migration.
    // Version-1 owner history is restored, never deleted; no user/case data
    // outside these additive columns is rewritten.
    await queryRunner.query(
      `UPDATE consultation_commerce.commerce_policies SET active=false WHERE version=2`,
    );
    await queryRunner.query(
      `UPDATE consultation_commerce.commerce_policies SET active=true WHERE version=1`,
    );
    await queryRunner.query(
      `DELETE FROM consultation_commerce.commerce_policies WHERE version=2`,
    );
    await queryRunner.query(
      `DROP POLICY IF EXISTS service_cases_lifecycle_v2 ON service_case.service_cases`,
    );
    for (const table of [
      'outbox_events',
      'workflow_transitions',
      'case_timeline',
      'outbox_delivery_attempts',
      'operational_metric_counters',
    ]) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table}_lifecycle_v2 ON service_case.${table}`,
      );
    }
    for (const table of [
      'commerce_policies',
      'commerce_policy_changes',
      'user_wallets',
      'wallet_ledger_entries',
      'free_trial_quotas',
      'trial_consumptions',
      'trial_allocations',
      'pro_plans',
      'user_subscriptions',
      'quota_consumptions',
      'consultation_orders',
      'provider_wallets',
      'provider_earnings',
      'settlement_runs',
      'consultation_refunds',
      'medical_file_grants',
      'operations_incidents',
      'incident_actions',
      'admin_action_logs',
    ]) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS ${table}_lifecycle_v2 ON consultation_commerce.${table}`,
      );
    }

    // Owner-created 2004 catalog/policy rows only.
    await queryRunner.query(
      `DELETE FROM service_case.sla_policies
        WHERE version=1 AND approval_status='engineering_validated'
          AND service_type_id IN (
            SELECT service_type_id FROM service_case.service_types
             WHERE domain='pharmacist_services' AND key='text_consultation')`,
    );
    await queryRunner.query(
      `DELETE FROM service_case.service_policies
        WHERE domain='pharmacist_services' AND key IN ('safety','assignment')
          AND version=1 AND approval_status='engineering_validated'`,
    );
    await queryRunner.query(
      `DELETE FROM service_case.service_types
        WHERE domain='medical_services' AND key='doctor_consultation' AND version=1`,
    );

    await queryRunner.query(
      `ALTER TABLE service_case.service_cases
         DROP CONSTRAINT IF EXISTS chk_service_cases_close_reason`,
    );
    for (const column of [
      'chat_started_at',
      'chat_expires_at',
      'closed_at',
      'close_reason_code',
      'close_reason_note',
      'end_requested_at',
      'end_requested_by',
      'end_confirmed_at',
      'appeal_deadline_at',
      'access_expires_at',
      'response_cycle_started_at',
      'response_cycle_due_at',
      'last_patient_message_at',
      'last_provider_response_at',
      'acceptance_expired_at',
      'auto_closed',
    ]) {
      await queryRunner.query(
        `ALTER TABLE service_case.service_cases DROP COLUMN IF EXISTS ${column}`,
      );
    }
    for (const column of [
      'appeal_deadline_at',
      'settlement_eligible_at',
      'settlement_date',
      'payment_status',
      'hold_reason',
      'closed_at',
    ]) {
      await queryRunner.query(
        `ALTER TABLE consultation_commerce.provider_earnings DROP COLUMN IF EXISTS ${column}`,
      );
    }
    for (const column of ['scheduled_for', 'appeal_hold_until']) {
      await queryRunner.query(
        `ALTER TABLE consultation_commerce.settlement_runs DROP COLUMN IF EXISTS ${column}`,
      );
    }

    for (const table of [
      'reports',
      'surveys',
      'appeals',
      'end_requests',
      'lifecycle_notices',
      'lifecycle_policies',
    ]) {
      await queryRunner.query(
        `DROP TABLE IF EXISTS ${LIFECYCLE_SCHEMA}.${table} CASCADE`,
      );
    }
    await queryRunner.query(
      `DROP SCHEMA IF EXISTS ${LIFECYCLE_SCHEMA} CASCADE`,
    );
  }
}
