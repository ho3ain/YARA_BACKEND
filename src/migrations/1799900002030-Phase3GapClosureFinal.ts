import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 3 Final Gap Closure — closes the 20 precise gaps found in the
 * Phase 3.1 audit so Phase 4 can start from a fully verified baseline.
 *
 *  1. Safety Rule/Protocol explicit fields (§6.1/§6.2): clinical source,
 *     approver name, age-group scope, service-type scope, related questions,
 *     trigger definitions, required action, patient guidance, human
 *     intervention, handoff, follow-up, legal approval, review dates, archive.
 *  2. SafetyAssessment/Escalation/Incident explicit fields (§7.1–§7.3):
 *     answer references, reason codes, required actions, correlation,
 *     reassessment link, priority, reassignment/escalation history,
 *     detected/reported timestamps, investigation status, corrective action.
 *  3. Matching explainability (§9.1): engine_version on runs/candidates.
 *  4. Stage 1 geography + service-specific (§9 #11/#19): provider service
 *     city + allowed service types, patient physical city.
 *  5. MatchingDecision + MatchEvent (§11.5): dedicated tables with FORCE RLS.
 *  6. Overdue escalation support (§5.2): index on sla_due_at + status.
 */
export class Phase3GapClosureFinal1799900002030 implements MigrationInterface {
  name = 'Phase3GapClosureFinal1799900002030';

  async up(q: QueryRunner): Promise<void> {
    // ── 1. safety_protocols explicit fields ─────────────────────────────
    await q.query(`
      ALTER TABLE safety.safety_protocols
        ADD COLUMN IF NOT EXISTS clinical_source text,
        ADD COLUMN IF NOT EXISTS clinical_approver_name varchar(120),
        ADD COLUMN IF NOT EXISTS age_group_scope jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS service_type_scope jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS related_question_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS trigger_definitions jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS required_action text,
        ADD COLUMN IF NOT EXISTS user_guidance_fa text,
        ADD COLUMN IF NOT EXISTS user_guidance_en text,
        ADD COLUMN IF NOT EXISTS human_intervention_policy jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS handoff_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS followup_requirements jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS legal_approval_status varchar(32),
        ADD COLUMN IF NOT EXISTS last_reviewed_at timestamptz,
        ADD COLUMN IF NOT EXISTS review_due_at timestamptz,
        ADD COLUMN IF NOT EXISTS archived_at timestamptz
    `);

    // ── 2. safety_rules explicit fields ─────────────────────────────────
    await q.query(`
      ALTER TABLE safety.safety_rules
        ADD COLUMN IF NOT EXISTS clinical_source text,
        ADD COLUMN IF NOT EXISTS clinical_approver_name varchar(120),
        ADD COLUMN IF NOT EXISTS age_group_scope jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS service_type_scope jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS required_action text,
        ADD COLUMN IF NOT EXISTS patient_guidance_fa text,
        ADD COLUMN IF NOT EXISTS patient_guidance_en text,
        ADD COLUMN IF NOT EXISTS human_intervention_policy jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS last_reviewed_at timestamptz,
        ADD COLUMN IF NOT EXISTS review_due_at timestamptz,
        ADD COLUMN IF NOT EXISTS archived_at timestamptz
    `);

    // ── 3. safety_assessments explicit fields ───────────────────────────
    await q.query(`
      ALTER TABLE safety.safety_assessments
        ADD COLUMN IF NOT EXISTS answer_references jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS reason_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS required_actions jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS correlation_id varchar(128),
        ADD COLUMN IF NOT EXISTS reassessment_of_id uuid
    `);

    // ── 4. safety_escalations explicit fields + overdue index ───────────
    await q.query(`
      ALTER TABLE safety.safety_escalations
        ADD COLUMN IF NOT EXISTS priority varchar(20),
        ADD COLUMN IF NOT EXISTS reassignment_history jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS escalation_history jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS overdue_notified_at timestamptz
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS idx_safety_escalations_overdue
        ON safety.safety_escalations (status, sla_due_at)
        WHERE sla_due_at IS NOT NULL
    `);

    // ── 5. safety_incidents explicit fields ─────────────────────────────
    await q.query(`
      ALTER TABLE safety.safety_incidents
        ADD COLUMN IF NOT EXISTS detected_at timestamptz,
        ADD COLUMN IF NOT EXISTS reported_at timestamptz,
        ADD COLUMN IF NOT EXISTS investigation_status varchar(32),
        ADD COLUMN IF NOT EXISTS corrective_action text
    `);

    // ── 6. Matching engine_version ──────────────────────────────────────
    await q.query(`
      ALTER TABLE care_matching.matching_runs
        ADD COLUMN IF NOT EXISTS engine_version varchar(32) NOT NULL DEFAULT 'phase3-v1'
    `);
    await q.query(`
      ALTER TABLE care_matching.care_match_candidates
        ADD COLUMN IF NOT EXISTS engine_version varchar(32) NOT NULL DEFAULT 'phase3-v1'
    `);

    // ── 7. Stage 1 geography + service-specific ─────────────────────────
    await q.query(`
      ALTER TABLE care_matching.provider_operational_profiles
        ADD COLUMN IF NOT EXISTS service_city varchar(120),
        ADD COLUMN IF NOT EXISTS service_location_note text,
        ADD COLUMN IF NOT EXISTS allowed_service_type_keys jsonb NOT NULL DEFAULT '[]'::jsonb
    `);
    await q.query(`
      ALTER TABLE care_matching.care_requests
        ADD COLUMN IF NOT EXISTS physical_city varchar(120)
    `);

    // ── 8. MatchingDecision + MatchEvent (§11.5) ────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS care_matching.matching_decisions (
        decision_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        run_id uuid NOT NULL REFERENCES care_matching.matching_runs(run_id) ON DELETE CASCADE,
        care_request_id uuid NOT NULL REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE,
        decision_type varchar(32) NOT NULL,
        chosen_provider_user_id uuid,
        chosen_provider_type varchar(24),
        policy_id uuid,
        policy_version int,
        engine_version varchar(32) NOT NULL DEFAULT 'phase3-v1',
        ai_execution_mode varchar(32) NOT NULL DEFAULT 'DISABLED_DETERMINISTIC_ONLY',
        decision_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS idx_matching_decisions_request
        ON care_matching.matching_decisions (care_request_id, created_at DESC)
    `);
    await q.query(`
      CREATE TABLE IF NOT EXISTS care_matching.match_events (
        event_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        care_request_id uuid NOT NULL REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE,
        run_id uuid REFERENCES care_matching.matching_runs(run_id) ON DELETE SET NULL,
        offer_id uuid,
        event_type varchar(64) NOT NULL,
        actor_user_id uuid,
        actor_role varchar(40),
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        correlation_id varchar(128),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS idx_match_events_request
        ON care_matching.match_events (care_request_id, created_at DESC)
    `);

    // ── 9. FORCE RLS + grants for new tables ────────────────────────────
    await q.query(`
      ALTER TABLE care_matching.matching_decisions ENABLE ROW LEVEL SECURITY
    `);
    await q.query(`
      ALTER TABLE care_matching.matching_decisions FORCE ROW LEVEL SECURITY
    `);
    await q.query(`
      ALTER TABLE care_matching.match_events ENABLE ROW LEVEL SECURITY
    `);
    await q.query(`
      ALTER TABLE care_matching.match_events FORCE ROW LEVEL SECURITY
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON care_matching.matching_decisions TO yara_runtime';
          EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON care_matching.match_events TO yara_runtime';
        END IF;
      END
      $$
    `);
    // RLS policies: owner/ops/service contexts (fail-closed when uncontexted).
    // Aligned with existing care_matching tables (e.g. domain_outbox_events):
    // service context 'matching-engine' must be able to write audit rows.
    await q.query(`
      DROP POLICY IF EXISTS matching_decisions_rls_v1 ON care_matching.matching_decisions
    `);
    await q.query(`
      CREATE POLICY matching_decisions_rls_v1 ON care_matching.matching_decisions
        USING (
          (current_setting('app.user_id', true) IS NOT NULL
            AND current_setting('app.user_id', true) <> '')
          OR NULLIF(current_setting('app.rls_service', true), '') = ANY (
            ARRAY['matching-engine', 'safety-engine', 'pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine']
          )
          OR care_matching.matching_has_permission('matching.operations.read')
          OR care_matching.matching_has_permission('matching.operations.manage')
        )
        WITH CHECK (
          (current_setting('app.user_id', true) IS NOT NULL
            AND current_setting('app.user_id', true) <> '')
          OR NULLIF(current_setting('app.rls_service', true), '') = ANY (
            ARRAY['matching-engine', 'safety-engine', 'pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine']
          )
          OR care_matching.matching_has_permission('matching.operations.manage')
        )
    `);
    await q.query(`
      DROP POLICY IF EXISTS match_events_rls_v1 ON care_matching.match_events
    `);
    await q.query(`
      CREATE POLICY match_events_rls_v1 ON care_matching.match_events
        USING (
          (current_setting('app.user_id', true) IS NOT NULL
            AND current_setting('app.user_id', true) <> '')
          OR NULLIF(current_setting('app.rls_service', true), '') = ANY (
            ARRAY['matching-engine', 'safety-engine', 'pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine']
          )
          OR care_matching.matching_has_permission('matching.operations.read')
          OR care_matching.matching_has_permission('matching.operations.manage')
        )
        WITH CHECK (
          (current_setting('app.user_id', true) IS NOT NULL
            AND current_setting('app.user_id', true) <> '')
          OR NULLIF(current_setting('app.rls_service', true), '') = ANY (
            ARRAY['matching-engine', 'safety-engine', 'pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine']
          )
          OR care_matching.matching_has_permission('matching.operations.manage')
        )
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS care_matching.match_events`);
    await q.query(`DROP TABLE IF EXISTS care_matching.matching_decisions`);
    await q.query(`
      ALTER TABLE care_matching.care_requests
        DROP COLUMN IF EXISTS physical_city
    `);
    await q.query(`
      ALTER TABLE care_matching.provider_operational_profiles
        DROP COLUMN IF EXISTS allowed_service_type_keys,
        DROP COLUMN IF EXISTS service_location_note,
        DROP COLUMN IF EXISTS service_city
    `);
    await q.query(`
      ALTER TABLE care_matching.care_match_candidates
        DROP COLUMN IF EXISTS engine_version
    `);
    await q.query(`
      ALTER TABLE care_matching.matching_runs
        DROP COLUMN IF EXISTS engine_version
    `);
    await q.query(`
      ALTER TABLE safety.safety_incidents
        DROP COLUMN IF EXISTS corrective_action,
        DROP COLUMN IF EXISTS investigation_status,
        DROP COLUMN IF EXISTS reported_at,
        DROP COLUMN IF EXISTS detected_at
    `);
    await q.query(`DROP INDEX IF EXISTS idx_safety_escalations_overdue`);
    await q.query(`
      ALTER TABLE safety.safety_escalations
        DROP COLUMN IF EXISTS overdue_notified_at,
        DROP COLUMN IF EXISTS escalation_history,
        DROP COLUMN IF EXISTS reassignment_history,
        DROP COLUMN IF EXISTS priority
    `);
    await q.query(`
      ALTER TABLE safety.safety_assessments
        DROP COLUMN IF EXISTS reassessment_of_id,
        DROP COLUMN IF EXISTS correlation_id,
        DROP COLUMN IF EXISTS required_actions,
        DROP COLUMN IF EXISTS reason_codes,
        DROP COLUMN IF EXISTS answer_references
    `);
    await q.query(`
      ALTER TABLE safety.safety_rules
        DROP COLUMN IF EXISTS archived_at,
        DROP COLUMN IF EXISTS review_due_at,
        DROP COLUMN IF EXISTS last_reviewed_at,
        DROP COLUMN IF EXISTS human_intervention_policy,
        DROP COLUMN IF EXISTS patient_guidance_en,
        DROP COLUMN IF EXISTS patient_guidance_fa,
        DROP COLUMN IF EXISTS required_action,
        DROP COLUMN IF EXISTS service_type_scope,
        DROP COLUMN IF EXISTS age_group_scope,
        DROP COLUMN IF EXISTS clinical_approver_name,
        DROP COLUMN IF EXISTS clinical_source
    `);
    await q.query(`
      ALTER TABLE safety.safety_protocols
        DROP COLUMN IF EXISTS archived_at,
        DROP COLUMN IF EXISTS review_due_at,
        DROP COLUMN IF EXISTS last_reviewed_at,
        DROP COLUMN IF EXISTS legal_approval_status,
        DROP COLUMN IF EXISTS followup_requirements,
        DROP COLUMN IF EXISTS handoff_fields,
        DROP COLUMN IF EXISTS human_intervention_policy,
        DROP COLUMN IF EXISTS user_guidance_en,
        DROP COLUMN IF EXISTS user_guidance_fa,
        DROP COLUMN IF EXISTS required_action,
        DROP COLUMN IF EXISTS trigger_definitions,
        DROP COLUMN IF EXISTS related_question_keys,
        DROP COLUMN IF EXISTS service_type_scope,
        DROP COLUMN IF EXISTS age_group_scope,
        DROP COLUMN IF EXISTS clinical_approver_name,
        DROP COLUMN IF EXISTS clinical_source
    `);
  }
}
