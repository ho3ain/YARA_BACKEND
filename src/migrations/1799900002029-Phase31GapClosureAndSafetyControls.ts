import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 3.1 — Gap Closure & Full Safety Lifecycle Controls:
 *  1. Safety Lifecycle completeness:
 *     - Pre-Intake safety acknowledgment timestamp (`care_requests.pre_intake_acknowledged_at`)
 *     - In-Session deterioration & Post-Consultation alert assessment/escalation trigger types
 *     - Post-Consultation `safety.safety_followups` table with FORCE RLS + `yara_runtime` grants
 *     - `safety.safety_incidents` enriched (`incident_type`, `owner_user_id`, `reported_role`) + patient complaint RLS
 *     - `safety.safety_protocols.governance_blueprint` populated with 7-part clinical blueprint schema (stays DRAFT/template-only)
 *  2. Hard Eligibility Stage 1 completeness (`care_matching`):
 *     - `provider_operational_profiles`: `supported_age_bands`, `supported_languages`, `requires_verified_specialty_for_topics`
 *     - `care_requests`: `required_language`, `patient_age_band`, `required_specialty_key`
 *     - `care_assignments`: `pre_connection_checks` (atomic 7-point check log) & `pre_connection_verified_at`
 *  3. Remove "permanent DB lockout" on `ai_execution_mode` so Phase 3 remains strictly deterministic
 *     in application & policy enforcement without locking future Phase 4+ schemas permanently.
 */
export class Phase31GapClosureAndSafetyControls1799900002029 implements MigrationInterface {
  name = 'Phase31GapClosureAndSafetyControls1799900002029';

  async up(q: QueryRunner): Promise<void> {
    // 1. Expand trigger_source, escalation_type, and future-safe AI execution mode options
    await q.query(`
      DO $$
      DECLARE
        c text;
      BEGIN
        FOR c IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'safety.safety_assessments'::regclass
            AND contype = 'c'
            AND (
              pg_get_constraintdef(oid) ILIKE '%trigger_source%'
              OR pg_get_constraintdef(oid) ILIKE '%ai_execution_mode%'
            )
        LOOP
          EXECUTE format('ALTER TABLE safety.safety_assessments DROP CONSTRAINT %I', c);
        END LOOP;

        FOR c IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'safety.safety_escalations'::regclass
            AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%escalation_type%'
        LOOP
          EXECUTE format('ALTER TABLE safety.safety_escalations DROP CONSTRAINT %I', c);
        END LOOP;

        FOR c IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'care_matching.matching_policies'::regclass
            AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%ai_execution_mode%'
        LOOP
          EXECUTE format('ALTER TABLE care_matching.matching_policies DROP CONSTRAINT %I', c);
        END LOOP;

        FOR c IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'care_matching.matching_runs'::regclass
            AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%ai_execution_mode%'
        LOOP
          EXECUTE format('ALTER TABLE care_matching.matching_runs DROP CONSTRAINT %I', c);
        END LOOP;

        FOR c IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'care_matching.care_requests'::regclass
            AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%urgency_declared%'
        LOOP
          EXECUTE format('ALTER TABLE care_matching.care_requests DROP CONSTRAINT %I', c);
        END LOOP;
      END
      $$
    `);

    await q.query(`
      ALTER TABLE safety.safety_assessments
      ADD CONSTRAINT chk_safety_assessments_trigger_source
      CHECK (trigger_source IN (
        'WIZARD_COMPATIBILITY','INTAKE_SUBMIT','CARE_REQUEST_SUBMIT',
        'ANSWER_RECONFIRMATION','MANUAL_REEVALUATION',
        'IN_SESSION_DETERIORATION','POST_CONSULTATION_ALERT'
      ))
    `);
    await q.query(`
      ALTER TABLE safety.safety_assessments
      ADD CONSTRAINT chk_safety_assessments_ai_mode
      CHECK (ai_execution_mode IN ('DISABLED_DETERMINISTIC_ONLY','ADVISORY_SHADOW','CLINICAL_DECISION_SUPPORT'))
    `);
    await q.query(`
      ALTER TABLE safety.safety_escalations
      ADD CONSTRAINT chk_safety_escalations_type
      CHECK (escalation_type IN (
        'EMERGENCY_REDIRECT','URGENT_CLINICAL_REVIEW','MISSING_DATA_SAFETY_HOLD',
        'CONTRADICTION_HOLD','IN_SESSION_DETERIORATION','POST_CONSULTATION_ALERT'
      ))
    `);
    await q.query(`
      ALTER TABLE care_matching.matching_policies
      ADD CONSTRAINT chk_matching_policies_ai_mode
      CHECK (ai_execution_mode IN ('DISABLED_DETERMINISTIC_ONLY','ADVISORY_SHADOW','CLINICAL_DECISION_SUPPORT'))
    `);
    await q.query(`
      ALTER TABLE care_matching.matching_runs
      ADD CONSTRAINT chk_matching_runs_ai_mode
      CHECK (ai_execution_mode IN ('DISABLED_DETERMINISTIC_ONLY','ADVISORY_SHADOW','CLINICAL_DECISION_SUPPORT'))
    `);
    await q.query(`
      ALTER TABLE care_matching.care_requests
      ADD CONSTRAINT chk_care_requests_urgency_declared
      CHECK (urgency_declared IN ('routine','urgent','unsure','emergency_flagged'))
    `);

    // 2. Safety Protocols 7-part clinical authoring blueprint schema (templates remain DRAFT & non-executable)
    await q.query(`
      ALTER TABLE safety.safety_protocols
      ADD COLUMN IF NOT EXISTS governance_blueprint jsonb NOT NULL DEFAULT '{}'::jsonb
    `);
    await q.query(
      `UPDATE safety.safety_protocols
       SET governance_blueprint = $1::jsonb
       WHERE is_template_only = true`,
      [
        JSON.stringify({
          clinical_authoring_status: 'PENDING_CLINICAL_AUTHORING',
          executable_in_runtime: false,
          required_intake_signals: {
            status: 'PENDING_CLINICAL_DEFINITION',
            question_keys: [],
          },
          activation_conditions: {
            status: 'PENDING_CLINICAL_DEFINITION',
            rule_asts: [],
          },
          patient_guidance: {
            status: 'PENDING_CLINICAL_APPROVAL',
            notice_required_fa_en: true,
          },
          booking_flow_action: {
            status: 'PENDING_CLINICAL_DEFINITION',
            default_on_trigger: 'STOP_OR_HOLD_CONSERVATIVE',
          },
          human_intervention_policy: {
            required: true,
            escalation_queue: 'clinical_safety_review',
          },
          allowed_handoff_fields: {
            blind_snapshot_only: true,
            clinical_summary_requires_consent: true,
          },
          incident_and_followup_policy: {
            auto_open_incident_on_deterioration: true,
            followup_required: true,
          },
        }),
      ],
    );

    // 3. Safety Incidents enrichment (complaints, in-session deterioration, high-risk operational cases)
    await q.query(`
      ALTER TABLE safety.safety_incidents
      ADD COLUMN IF NOT EXISTS incident_type varchar(40) NOT NULL DEFAULT 'CLINICAL_SAFETY_SIGNAL',
      ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS reported_role varchar(32)
    `);
    await q.query(`
      ALTER TABLE safety.safety_incidents
      DROP CONSTRAINT IF EXISTS chk_safety_incidents_type
    `);
    await q.query(`
      ALTER TABLE safety.safety_incidents
      ADD CONSTRAINT chk_safety_incidents_type
      CHECK (incident_type IN (
        'CLINICAL_SAFETY_SIGNAL','IN_SESSION_DETERIORATION',
        'SAFETY_COMPLAINT','HIGH_RISK_BREACH',
        'POST_CONSULTATION_ALERT','POLICY_OR_JURISDICTION_BREACH'
      ))
    `);
    await q.query(`
      CREATE POLICY safety_incidents_patient_own_v1 ON safety.safety_incidents
      FOR ALL USING (
        reported_by = NULLIF(current_setting('app.user_id', true), '')::uuid
        OR owner_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      ) WITH CHECK (
        reported_by = NULLIF(current_setting('app.user_id', true), '')::uuid
        OR owner_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      )
    `);

    // 4. Post-Consultation Safety Follow-ups (`safety.safety_followups`) with FORCE RLS
    await q.query(`
      CREATE TABLE safety.safety_followups (
        followup_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE CASCADE,
        care_request_id uuid REFERENCES care_matching.care_requests(care_request_id) ON DELETE SET NULL,
        assessment_id uuid REFERENCES safety.safety_assessments(assessment_id) ON DELETE SET NULL,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        provider_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        followup_type varchar(40) NOT NULL DEFAULT 'POST_CONSULTATION_GUIDANCE'
          CHECK (followup_type IN ('POST_CONSULTATION_GUIDANCE','SAFETY_CHECK_IN','INCIDENT_FOLLOWUP')),
        warning_signs_fa text NOT NULL,
        warning_signs_en text,
        action_plan_fa text NOT NULL,
        due_at timestamptz,
        status varchar(32) NOT NULL DEFAULT 'SCHEDULED'
          CHECK (status IN ('SCHEDULED','ACKNOWLEDGED_BY_PATIENT','ESCALATED_DETERIORATION','COMPLETED','CANCELLED')),
        patient_reported_deterioration boolean NOT NULL DEFAULT false,
        patient_notes text,
        acknowledged_at timestamptz,
        completed_at timestamptz,
        created_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_safety_followups_case_owner
      ON safety.safety_followups (service_case_id, owner_user_id, status)
    `);
    await q.query(
      `ALTER TABLE safety.safety_followups ENABLE ROW LEVEL SECURITY`,
    );
    await q.query(
      `ALTER TABLE safety.safety_followups FORCE ROW LEVEL SECURITY`,
    );
    await q.query(`
      CREATE POLICY safety_followups_rls_v1 ON safety.safety_followups
      FOR ALL USING (
        owner_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        OR provider_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        OR NULLIF(current_setting('app.rls_service', true), '') IN ('safety-engine','matching-engine')
        OR safety.safety_has_permission('safety.operations.read')
        OR safety.safety_has_permission('safety.operations.manage')
      ) WITH CHECK (
        owner_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        OR provider_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        OR NULLIF(current_setting('app.rls_service', true), '') IN ('safety-engine','matching-engine')
        OR safety.safety_has_permission('safety.operations.manage')
      )
    `);

    // 5. Hard Eligibility Stage 1 & Pre-Intake / Pre-Connection columns on care_matching
    await q.query(`
      ALTER TABLE care_matching.provider_operational_profiles
      ADD COLUMN IF NOT EXISTS supported_age_bands jsonb NOT NULL DEFAULT '["under_18","18_39","40_64","65_plus"]'::jsonb,
      ADD COLUMN IF NOT EXISTS supported_languages jsonb NOT NULL DEFAULT '["fa"]'::jsonb,
      ADD COLUMN IF NOT EXISTS requires_verified_specialty_for_topics boolean NOT NULL DEFAULT false
    `);
    await q.query(`
      ALTER TABLE care_matching.care_requests
      ADD COLUMN IF NOT EXISTS required_language varchar(12),
      ADD COLUMN IF NOT EXISTS patient_age_band varchar(24),
      ADD COLUMN IF NOT EXISTS required_specialty_key varchar(120),
      ADD COLUMN IF NOT EXISTS pre_intake_acknowledged_at timestamptz
    `);
    await q.query(`
      ALTER TABLE care_matching.care_assignments
      ADD COLUMN IF NOT EXISTS pre_connection_checks jsonb NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS pre_connection_verified_at timestamptz
    `);

    // 6. Least-privilege runtime role grants
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON safety.safety_followups TO yara_runtime;
        END IF;
      END
      $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE care_matching.care_assignments
      DROP COLUMN IF EXISTS pre_connection_verified_at,
      DROP COLUMN IF EXISTS pre_connection_checks
    `);
    await q.query(`
      ALTER TABLE care_matching.care_requests
      DROP COLUMN IF EXISTS pre_intake_acknowledged_at,
      DROP COLUMN IF EXISTS required_specialty_key,
      DROP COLUMN IF EXISTS patient_age_band,
      DROP COLUMN IF EXISTS required_language
    `);
    await q.query(`
      ALTER TABLE care_matching.provider_operational_profiles
      DROP COLUMN IF EXISTS requires_verified_specialty_for_topics,
      DROP COLUMN IF EXISTS supported_languages,
      DROP COLUMN IF EXISTS supported_age_bands
    `);

    await q.query(`DROP TABLE IF EXISTS safety.safety_followups`);
    await q.query(
      `DROP POLICY IF EXISTS safety_incidents_patient_own_v1 ON safety.safety_incidents`,
    );
    await q.query(`
      ALTER TABLE safety.safety_incidents
      DROP CONSTRAINT IF EXISTS chk_safety_incidents_type,
      DROP COLUMN IF EXISTS reported_role,
      DROP COLUMN IF EXISTS owner_user_id,
      DROP COLUMN IF EXISTS incident_type
    `);
    await q.query(`
      ALTER TABLE safety.safety_protocols
      DROP COLUMN IF EXISTS governance_blueprint
    `);

    await q.query(`
      ALTER TABLE care_matching.care_requests
      DROP CONSTRAINT IF EXISTS chk_care_requests_urgency_declared
    `);
    await q.query(`
      ALTER TABLE care_matching.care_requests
      ADD CONSTRAINT chk_care_requests_urgency_declared_v1
      CHECK (urgency_declared IN ('routine','urgent','unsure'))
    `);
    await q.query(`
      ALTER TABLE care_matching.matching_runs
      DROP CONSTRAINT IF EXISTS chk_matching_runs_ai_mode
    `);
    await q.query(`
      ALTER TABLE care_matching.matching_policies
      DROP CONSTRAINT IF EXISTS chk_matching_policies_ai_mode
    `);
    await q.query(`
      ALTER TABLE safety.safety_escalations
      DROP CONSTRAINT IF EXISTS chk_safety_escalations_type
    `);
    await q.query(`
      ALTER TABLE safety.safety_assessments
      DROP CONSTRAINT IF EXISTS chk_safety_assessments_ai_mode,
      DROP CONSTRAINT IF EXISTS chk_safety_assessments_trigger_source
    `);
  }
}
