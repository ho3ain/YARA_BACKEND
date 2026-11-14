import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 3 — Safety Engine Foundation (`safety` schema):
 *  - Deterministic, rule-based 7-layer safety assessment & per-layer trace
 *  - Versioned SafetyRules & SafetyProtocols across 12 clinical categories
 *    with strict Separation-of-Duties (Author != Clinical Approver != Publisher)
 *  - Inactive DRAFT templates only for 12 clinical scenario categories (zero
 *    fabricated medical thresholds or active unapproved clinical triggers)
 *  - Urgent Clinical Review Queue (`safety_escalations`) & `safety_incidents`
 *  - Policy-driven jurisdiction (`IR` active only) & conservative missing/unknown rules
 *  - FORCE ROW LEVEL SECURITY + least-privilege `yara_runtime` grants
 */
export class Phase3SafetyEngineFoundation1799900002027 implements MigrationInterface {
  name = 'Phase3SafetyEngineFoundation1799900002027';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE SCHEMA IF NOT EXISTS safety`);

    // 1. Permissions & RBAC (Authoring vs Clinical Review/Approval vs Publication vs Safety Ops)
    const perms: Array<[string, string[]]> = [
      [
        'safety.governance.read',
        ['admin', 'super_admin', 'doctor', 'pharmacist'],
      ],
      ['safety.rule.manage', ['admin', 'super_admin']],
      ['safety.protocol.manage', ['admin', 'super_admin']],
      ['safety.clinical.review', ['doctor', 'pharmacist', 'super_admin']],
      ['safety.clinical.approve', ['doctor', 'pharmacist', 'super_admin']],
      ['safety.governance.publish', ['admin', 'super_admin']],
      ['safety.policy.manage', ['admin', 'super_admin']],
      [
        'safety.operations.read',
        ['admin', 'super_admin', 'doctor', 'pharmacist'],
      ],
      [
        'safety.operations.manage',
        ['admin', 'super_admin', 'doctor', 'pharmacist'],
      ],
    ];
    for (const [code, roles] of perms) {
      await q.query(
        `INSERT INTO auth.permissions (code, description) VALUES ($1, $1) ON CONFLICT (code) DO NOTHING`,
        [code],
      );
      await q.query(
        `INSERT INTO auth.role_permissions (role, permission_id)
         SELECT r, permission_id
         FROM auth.permissions
         CROSS JOIN unnest($2::text[]) r
         WHERE code = $1
         ON CONFLICT DO NOTHING`,
        [code, roles],
      );
    }

    // 2. Live permission helper (enforces current provider authority for doctors/pharmacists)
    await q.query(`
      CREATE OR REPLACE FUNCTION safety.safety_has_permission(perm_code text)
      RETURNS boolean
      LANGUAGE sql
      STABLE
      AS $$
        SELECT EXISTS (
          SELECT 1
          FROM auth.users u
          JOIN auth.role_permissions rp ON rp.role = u.role
          JOIN auth.permissions p ON p.permission_id = rp.permission_id
          WHERE u.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND u.status = 'active'
            AND p.code = perm_code
            AND (
              u.role NOT IN ('doctor', 'pharmacist')
              OR user_profiles.provider_is_eligible(u.user_id, NULL)
            )
        )
      $$
    `);

    await q.query(`
      CREATE OR REPLACE FUNCTION safety.prevent_immutable_mutation()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RAISE EXCEPTION 'IMMUTABLE_SAFETY_RECORD';
      END
      $$
    `);

    await q.query(`
      CREATE OR REPLACE FUNCTION safety.enforce_governance_sod()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.governance_status IN ('APPROVED', 'PUBLISHED') THEN
          IF NEW.clinical_reviewed_by IS NULL OR NEW.clinical_approved_at IS NULL THEN
            RAISE EXCEPTION 'CLINICAL_APPROVAL_METADATA_REQUIRED';
          END IF;
          IF NEW.created_by IS NOT NULL AND NEW.clinical_reviewed_by = NEW.created_by THEN
            RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN';
          END IF;
          IF NEW.submitted_by IS NOT NULL AND NEW.clinical_reviewed_by = NEW.submitted_by THEN
            RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN';
          END IF;
        END IF;
        IF NEW.governance_status = 'PUBLISHED' THEN
          IF NEW.published_by IS NULL OR NEW.published_at IS NULL THEN
            RAISE EXCEPTION 'PUBLICATION_METADATA_REQUIRED';
          END IF;
          IF NEW.published_by = NEW.clinical_reviewed_by THEN
            RAISE EXCEPTION 'SEPARATION_OF_DUTIES_PUBLISHER_CANNOT_BE_APPROVER';
          END IF;
          IF NEW.is_template_only = true THEN
            RAISE EXCEPTION 'TEMPLATE_ONLY_CANNOT_BE_PUBLISHED';
          END IF;
        END IF;
        RETURN NEW;
      END
      $$
    `);

    const scenarioCategoriesSql = `'CARDIOPULMONARY_CHEST_PAIN','NEUROLOGICAL_STROKE_SEIZURE','ANAPHYLAXIS_AIRWAY','BLEEDING_TRAUMA','MENTAL_HEALTH_SELF_HARM','PEDIATRIC_HIGH_RISK','PREGNANCY_OBSTETRIC_RISK','PREVENTIVE_DRUG_TOXICITY_OVERDOSE','INFECTIOUS_SEPSIS_FEVER','CHRONIC_DECOMPENSATION','SENSITIVE_VULNERABLE_MINOR_REPRESENTATIVE','OUT_OF_TELEMEDICINE_SCOPE'`;
    const govStatusesSql = `'DRAFT','SUBMITTED_FOR_REVIEW','CLINICAL_REVIEW','CHANGES_REQUESTED','APPROVED','PUBLISHED','DEPRECATED','REJECTED','SUSPENDED','ARCHIVED'`;

    // 3. Versioned Safety Protocols (12 clinical scenario categories)
    await q.query(`
      CREATE TABLE safety.safety_protocols (
        protocol_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        protocol_key varchar(120) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        parent_version_id uuid REFERENCES safety.safety_protocols(protocol_id) ON DELETE SET NULL,
        scenario_category varchar(64) NOT NULL CHECK (scenario_category IN (${scenarioCategoriesSql})),
        title_fa text NOT NULL CHECK (length(trim(title_fa)) > 0),
        title_en text NOT NULL CHECK (length(trim(title_en)) > 0),
        description_fa text,
        description_en text,
        provider_type_scope varchar(24) NOT NULL DEFAULT 'both' CHECK (provider_type_scope IN ('doctor','pharmacist','both')),
        country_scope jsonb NOT NULL DEFAULT '["IR"]'::jsonb,
        modality_scope jsonb NOT NULL DEFAULT '["text_consultation","phone_consultation","video_consultation","in_person","unsure"]'::jsonb,
        default_routing_path varchar(32) NOT NULL DEFAULT 'URGENT_CLINICAL_REVIEW' CHECK (default_routing_path IN ('EMERGENCY','URGENT_CLINICAL_REVIEW','ROUTINE')),
        escalation_policy jsonb NOT NULL DEFAULT '{}'::jsonb,
        emergency_notice_fa text,
        emergency_notice_en text,
        missing_answer_policy varchar(32) NOT NULL DEFAULT 'CONSERVATIVE_HOLD' CHECK (missing_answer_policy IN ('CONSERVATIVE_HOLD','RESTRICT_MODALITY','REQUIRE_RECONFIRMATION','ESCALATE_URGENT')),
        is_template_only boolean NOT NULL DEFAULT false,
        requires_clinical_approval boolean NOT NULL DEFAULT true,
        governance_status varchar(30) NOT NULL DEFAULT 'DRAFT' CHECK (governance_status IN (${govStatusesSql})),
        effective_from timestamptz,
        effective_to timestamptz,
        change_summary text NOT NULL DEFAULT '',
        change_reason text,
        review_notes text,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        submitted_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        submitted_at timestamptz,
        clinical_reviewed_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        clinical_approved_at timestamptz,
        published_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        published_at timestamptz,
        deprecated_at timestamptz,
        row_version int NOT NULL DEFAULT 1 CHECK (row_version > 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (protocol_key, version)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_safety_protocols_published
      ON safety.safety_protocols (protocol_key)
      WHERE governance_status = 'PUBLISHED'
    `);
    await q.query(`
      CREATE TRIGGER trg_safety_protocols_sod
      BEFORE INSERT OR UPDATE ON safety.safety_protocols
      FOR EACH ROW EXECUTE FUNCTION safety.enforce_governance_sod()
    `);

    // 4. Versioned Safety Rules (7-layer deterministic rule catalog)
    await q.query(`
      CREATE TABLE safety.safety_rules (
        rule_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        rule_key varchar(120) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        parent_version_id uuid REFERENCES safety.safety_rules(rule_id) ON DELETE SET NULL,
        protocol_id uuid REFERENCES safety.safety_protocols(protocol_id) ON DELETE SET NULL,
        scenario_category varchar(64) NOT NULL CHECK (scenario_category IN (${scenarioCategoriesSql})),
        safety_layer varchar(32) NOT NULL CHECK (safety_layer IN (
          'L1_CRITICAL_RED_FLAG','L2_SCOPE_JURISDICTION','L3_CLINICAL_PROTOCOL',
          'L4_MISSING_CONTRADICTORY','L5_MEDICATION_CONTRACT','L6_CLINICAL_RECORD_CONTRACT','L7_FINAL_DISPOSITION'
        )),
        rule_category varchar(40) NOT NULL CHECK (rule_category IN (
          'EMERGENCY_TRIGGER','URGENT_REVIEW_TRIGGER','MODALITY_RESTRICTION',
          'SCOPE_BOUNDARY','MISSING_DATA_CONSERVATIVE','MEDICATION_INTERACTION_CONTRACT',
          'RECORD_SIGNAL_CONTRACT','CONTINUITY_GUARD'
        )),
        provider_type_scope varchar(24) NOT NULL DEFAULT 'both' CHECK (provider_type_scope IN ('doctor','pharmacist','both')),
        country_scope jsonb NOT NULL DEFAULT '["IR"]'::jsonb,
        topic_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
        priority int NOT NULL DEFAULT 100,
        title_fa text NOT NULL CHECK (length(trim(title_fa)) > 0),
        title_en text NOT NULL CHECK (length(trim(title_en)) > 0),
        rationale text,
        condition_ast jsonb NOT NULL,
        effect_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        routing_impact varchar(32) NOT NULL DEFAULT 'URGENT_CLINICAL_REVIEW' CHECK (routing_impact IN ('EMERGENCY','URGENT_CLINICAL_REVIEW','ROUTINE','FLAG_ONLY')),
        is_template_only boolean NOT NULL DEFAULT false,
        requires_clinical_approval boolean NOT NULL DEFAULT true,
        governance_status varchar(30) NOT NULL DEFAULT 'DRAFT' CHECK (governance_status IN (${govStatusesSql})),
        effective_from timestamptz,
        effective_to timestamptz,
        change_summary text NOT NULL DEFAULT '',
        change_reason text,
        review_notes text,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        submitted_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        submitted_at timestamptz,
        clinical_reviewed_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        clinical_approved_at timestamptz,
        published_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        published_at timestamptz,
        deprecated_at timestamptz,
        row_version int NOT NULL DEFAULT 1 CHECK (row_version > 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (rule_key, version)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_safety_rules_published
      ON safety.safety_rules (rule_key)
      WHERE governance_status = 'PUBLISHED'
    `);
    await q.query(`
      CREATE TRIGGER trg_safety_rules_sod
      BEFORE INSERT OR UPDATE ON safety.safety_rules
      FOR EACH ROW EXECUTE FUNCTION safety.enforce_governance_sod()
    `);

    // 5. Policy-Driven Safety Configuration (Iran-only active market, conservative flags, AI disabled)
    await q.query(`
      CREATE TABLE safety.safety_policies (
        policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        policy_key varchar(64) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        active boolean NOT NULL DEFAULT false,
        config jsonb NOT NULL,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        approved_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        approved_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (policy_key, version),
        CHECK (approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_safety_policies_one_active
      ON safety.safety_policies (policy_key)
      WHERE active = true
    `);

    await q.query(
      `INSERT INTO safety.safety_policies (policy_key, version, active, config)
       VALUES ('global_safety_policy', 1, true, $1::jsonb)
       ON CONFLICT (policy_key, version) DO NOTHING`,
      [
        JSON.stringify({
          active_jurisdictions: ['IR'],
          cross_border_enabled: false,
          active_provider_categories: ['doctor', 'pharmacist'],
          ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
          conservative_unknown_action: 'URGENT_CLINICAL_REVIEW',
          conservative_declined_action: 'URGENT_CLINICAL_REVIEW',
          conservative_invalidated_action: 'BLOCK_UNTIL_RECONFIRMED',
          conservative_missing_safety_critical_action: 'URGENT_CLINICAL_REVIEW',
          urgent_review_sla_minutes: 30,
          emergency_redirect_enabled: true,
          emergency_hotline_ir: '115',
        }),
      ],
    );

    // 6. Immutable Safety Governance Events
    await q.query(`
      CREATE TABLE safety.safety_governance_events (
        event_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        entity_type varchar(32) NOT NULL CHECK (entity_type IN ('SAFETY_RULE','SAFETY_PROTOCOL','SAFETY_POLICY')),
        entity_id uuid NOT NULL,
        entity_key varchar(120) NOT NULL,
        entity_version int NOT NULL,
        from_status varchar(32),
        to_status varchar(32) NOT NULL,
        actor_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actor_role varchar(40) NOT NULL,
        reason text NOT NULL DEFAULT '',
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_safety_gov_events_entity
      ON safety.safety_governance_events (entity_type, entity_id, created_at)
    `);
    await q.query(`
      CREATE TRIGGER trg_safety_governance_events_immutable
      BEFORE UPDATE OR DELETE ON safety.safety_governance_events
      FOR EACH ROW EXECUTE FUNCTION safety.prevent_immutable_mutation()
    `);

    // 7. Immutable Safety Assessments & 7-Layer Evaluation Trace
    await q.query(`
      CREATE TABLE safety.safety_assessments (
        assessment_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        care_request_id uuid,
        intake_session_id uuid REFERENCES intake.intake_sessions(session_id) ON DELETE SET NULL,
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actual_patient_id uuid,
        assessment_version int NOT NULL DEFAULT 1 CHECK (assessment_version > 0),
        trigger_source varchar(40) NOT NULL CHECK (trigger_source IN (
          'WIZARD_COMPATIBILITY','INTAKE_SUBMIT','CARE_REQUEST_SUBMIT','ANSWER_RECONFIRMATION','MANUAL_REEVALUATION'
        )),
        physical_country_code varchar(8) NOT NULL,
        provider_type_target varchar(24),
        routing_path varchar(32) NOT NULL CHECK (routing_path IN ('EMERGENCY','URGENT_CLINICAL_REVIEW','ROUTINE')),
        safety_disposition varchar(40) NOT NULL CHECK (safety_disposition IN (
          'BLOCKED_EMERGENCY','HOLD_URGENT_REVIEW','BLOCKED_JURISDICTION','BLOCKED_INCOMPLETE_CLINICAL','CLEARED_WITH_FLAGS','CLEARED'
        )),
        matching_permitted boolean NOT NULL DEFAULT false,
        ai_execution_mode varchar(32) NOT NULL DEFAULT 'DISABLED_DETERMINISTIC_ONLY' CHECK (ai_execution_mode = 'DISABLED_DETERMINISTIC_ONLY'),
        pinned_policy_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
        pinned_rules_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
        triggered_flags jsonb NOT NULL DEFAULT '[]'::jsonb,
        conservative_gaps jsonb NOT NULL DEFAULT '[]'::jsonb,
        integration_contracts jsonb NOT NULL DEFAULT '{}'::jsonb,
        status varchar(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUPERSEDED')),
        input_fingerprint varchar(128) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_safety_assessments_req_active
      ON safety.safety_assessments (care_request_id, status, created_at DESC)
    `);
    await q.query(`
      CREATE INDEX ix_safety_assessments_owner
      ON safety.safety_assessments (owner_user_id, created_at DESC)
    `);

    await q.query(`
      CREATE TABLE safety.safety_layer_results (
        layer_result_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        assessment_id uuid NOT NULL REFERENCES safety.safety_assessments(assessment_id) ON DELETE CASCADE,
        layer_code varchar(32) NOT NULL CHECK (layer_code IN (
          'L1_CRITICAL_RED_FLAG','L2_SCOPE_JURISDICTION','L3_CLINICAL_PROTOCOL',
          'L4_MISSING_CONTRADICTORY','L5_MEDICATION_CONTRACT','L6_CLINICAL_RECORD_CONTRACT','L7_FINAL_DISPOSITION'
        )),
        layer_order int NOT NULL CHECK (layer_order BETWEEN 1 AND 7),
        outcome varchar(32) NOT NULL CHECK (outcome IN (
          'PASS','WARNING_FLAG','CONSERVATIVE_HOLD','URGENT_REVIEW','EMERGENCY_STOP','CONTRACT_UNAVAILABLE','BLOCKED_SCOPE'
        )),
        matched_rule_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
        details jsonb NOT NULL DEFAULT '{}'::jsonb,
        evaluated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (assessment_id, layer_code)
      )
    `);
    await q.query(`
      CREATE TRIGGER trg_safety_layer_results_immutable
      BEFORE UPDATE OR DELETE ON safety.safety_layer_results
      FOR EACH ROW EXECUTE FUNCTION safety.prevent_immutable_mutation()
    `);

    // 8. Urgent Clinical Review Queue (`safety_escalations`) & Safety Incidents
    await q.query(`
      CREATE TABLE safety.safety_escalations (
        escalation_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        assessment_id uuid NOT NULL REFERENCES safety.safety_assessments(assessment_id) ON DELETE RESTRICT,
        care_request_id uuid,
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        escalation_type varchar(32) NOT NULL CHECK (escalation_type IN (
          'EMERGENCY_REDIRECT','URGENT_CLINICAL_REVIEW','MISSING_DATA_SAFETY_HOLD','CONTRADICTION_HOLD'
        )),
        severity varchar(20) NOT NULL CHECK (severity IN ('CRITICAL','HIGH','MODERATE')),
        status varchar(32) NOT NULL DEFAULT 'OPEN' CHECK (status IN (
          'OPEN','CLAIMED','IN_REVIEW','ESCALATED_EMERGENCY','CLEARED_FOR_MATCHING','REFERRED_EXTERNAL','CLOSED_WITHDRAWN'
        )),
        assigned_reviewer_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        claimed_at timestamptz,
        sla_due_at timestamptz,
        resolved_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        resolved_at timestamptz,
        resolution_action varchar(40),
        resolution_notes text,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        row_version int NOT NULL DEFAULT 1 CHECK (row_version > 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_safety_escalations_queue
      ON safety.safety_escalations (status, severity, created_at)
    `);

    await q.query(`
      CREATE TABLE safety.safety_incidents (
        incident_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        escalation_id uuid REFERENCES safety.safety_escalations(escalation_id) ON DELETE SET NULL,
        assessment_id uuid REFERENCES safety.safety_assessments(assessment_id) ON DELETE SET NULL,
        care_request_id uuid,
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL,
        incident_code varchar(40) NOT NULL UNIQUE,
        scenario_category varchar(64),
        severity varchar(20) NOT NULL CHECK (severity IN ('CRITICAL','HIGH','MODERATE','LOW')),
        status varchar(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','INVESTIGATING','MITIGATED','CLOSED')),
        summary_non_phi text NOT NULL,
        reported_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        assigned_to uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        timeline jsonb NOT NULL DEFAULT '[]'::jsonb,
        closed_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        closed_at timestamptz,
        closure_notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    // 9. Seed 12 Clinical Scenario Category Inactive DRAFT Templates (NO medical thresholds!)
    const scenarioTemplates: Array<[string, string, string, string, string]> = [
      [
        'tpl_cardiopulmonary_chest_pain',
        'CARDIOPULMONARY_CHEST_PAIN',
        'الگوی پیش‌نویس: علائم قلبی-تنفسی و درد قفسه سینه (نیازمند تأیید بالینی)',
        'Draft Template: Cardiopulmonary & Chest Pain Screening (Pending Clinical Approval)',
        'both',
      ],
      [
        'tpl_neurological_stroke_seizure',
        'NEUROLOGICAL_STROKE_SEIZURE',
        'الگوی پیش‌نویس: علائم عصبی حاد، تشنج یا کاهش هوشیاری (نیازمند تأیید بالینی)',
        'Draft Template: Acute Neurological, Stroke & Seizure (Pending Clinical Approval)',
        'doctor',
      ],
      [
        'tpl_anaphylaxis_airway',
        'ANAPHYLAXIS_AIRWAY',
        'الگوی پیش‌نویس: واکنش آلرژیک شدید و انسداد راه هوایی (نیازمند تأیید بالینی)',
        'Draft Template: Anaphylaxis & Airway Compromise (Pending Clinical Approval)',
        'both',
      ],
      [
        'tpl_bleeding_trauma',
        'BLEEDING_TRAUMA',
        'الگوی پیش‌نویس: خونریزی شدید یا تروما (نیازمند تأیید بالینی)',
        'Draft Template: Severe Bleeding & Trauma (Pending Clinical Approval)',
        'doctor',
      ],
      [
        'tpl_mental_health_self_harm',
        'MENTAL_HEALTH_SELF_HARM',
        'الگوی پیش‌نویس: بحران سلامت روان و خطر آسیب به خود (نیازمند تأیید بالینی)',
        'Draft Template: Mental Health Crisis & Self-Harm Risk (Pending Clinical Approval)',
        'doctor',
      ],
      [
        'tpl_pediatric_high_risk',
        'PEDIATRIC_HIGH_RISK',
        'الگوی پیش‌نویس: سناریوی پرخطر کودکان و نوزادان (نیازمند تأیید بالینی)',
        'Draft Template: Pediatric High-Risk Scenarios (Pending Clinical Approval)',
        'both',
      ],
      [
        'tpl_pregnancy_obstetric_risk',
        'PREGNANCY_OBSTETRIC_RISK',
        'الگوی پیش‌نویس: بارداری و علائم هشدار مامایی (نیازمند تأیید بالینی)',
        'Draft Template: Pregnancy & Obstetric Risk (Pending Clinical Approval)',
        'both',
      ],
      [
        'tpl_drug_toxicity_overdose',
        'PREVENTIVE_DRUG_TOXICITY_OVERDOSE',
        'الگوی پیش‌نویس: مسمومیت، تداخل پرخطر یا مصرف بیش‌ازحد دارو (نیازمند تأیید بالینی)',
        'Draft Template: Drug Toxicity, Overdose & High-Risk Interactions (Pending Clinical Approval)',
        'both',
      ],
      [
        'tpl_infectious_sepsis_fever',
        'INFECTIOUS_SEPSIS_FEVER',
        'الگوی پیش‌نویس: تب شدید و علائم عفونت سیستمیک (نیازمند تأیید بالینی)',
        'Draft Template: Severe Infection & Sepsis Indicators (Pending Clinical Approval)',
        'doctor',
      ],
      [
        'tpl_chronic_decompensation',
        'CHRONIC_DECOMPENSATION',
        'الگوی پیش‌نویس: تشدید حاد بیماری‌های مزمن (نیازمند تأیید بالینی)',
        'Draft Template: Acute Decompensation of Chronic Illness (Pending Clinical Approval)',
        'both',
      ],
      [
        'tpl_sensitive_vulnerable',
        'SENSITIVE_VULNERABLE_MINOR_REPRESENTATIVE',
        'الگوی پیش‌نویس: بیماران آسیب‌پذیر، صغار و درخواست توسط نماینده (نیازمند تأیید بالینی)',
        'Draft Template: Vulnerable Subject, Minor & Representative Safeguards (Pending Clinical Approval)',
        'both',
      ],
      [
        'tpl_out_of_telemedicine_scope',
        'OUT_OF_TELEMEDICINE_SCOPE',
        'الگوی پیش‌نویس: موارد خارج از دامنه مشاوره غیرحضوری (نیازمند تأیید بالینی)',
        'Draft Template: Out of Telemedicine Scope Safeguards (Pending Clinical Approval)',
        'both',
      ],
    ];
    for (const [key, cat, titleFa, titleEn, scope] of scenarioTemplates) {
      await q.query(
        `INSERT INTO safety.safety_protocols (
           protocol_key, version, scenario_category, title_fa, title_en,
           description_fa, description_en, provider_type_scope, country_scope,
           default_routing_path, escalation_policy, is_template_only,
           requires_clinical_approval, governance_status
         ) VALUES (
           $1, 1, $2, $3, $4,
           'الگوی ساختاری غیرفعال بدون آستانه‌های بالینی؛ نیازمند تکمیل، بازبینی و تصویب توسط حاکمیت بالینی.',
           'Inactive structural template without clinical thresholds; requires Clinical Governance authoring, review, and approval before activation.',
           $5, '["IR"]'::jsonb, 'URGENT_CLINICAL_REVIEW',
           '{"template_placeholder":true,"requires_clinical_authoring":true}'::jsonb,
           true, true, 'DRAFT'
         )
         ON CONFLICT (protocol_key, version) DO NOTHING`,
        [key, cat, titleFa, titleEn, scope],
      );
    }

    // 10. ENABLE + FORCE ROW LEVEL SECURITY across ALL safety tables
    const safetyTables = [
      'safety_protocols',
      'safety_rules',
      'safety_policies',
      'safety_governance_events',
      'safety_assessments',
      'safety_layer_results',
      'safety_escalations',
      'safety_incidents',
    ];
    for (const t of safetyTables) {
      await q.query(`ALTER TABLE safety.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE safety.${t} FORCE ROW LEVEL SECURITY`);
    }

    const actorExpr = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
    const activeUser = `EXISTS (SELECT 1 FROM auth.users u WHERE u.user_id = ${actorExpr} AND u.status = 'active')`;
    const serviceRead = `NULLIF(current_setting('app.rls_service', true), '') IN ('safety-engine', 'matching-engine', 'pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine')`;

    // Protocols & Rules RLS
    for (const tbl of ['safety_protocols', 'safety_rules']) {
      await q.query(`
        CREATE POLICY ${tbl}_read_v1 ON safety.${tbl}
        FOR SELECT USING (
          (governance_status = 'PUBLISHED' AND ${activeUser})
          OR ${serviceRead}
          OR safety.safety_has_permission('safety.rule.manage')
          OR safety.safety_has_permission('safety.protocol.manage')
          OR safety.safety_has_permission('safety.clinical.review')
          OR safety.safety_has_permission('safety.clinical.approve')
          OR safety.safety_has_permission('safety.governance.publish')
          OR safety.safety_has_permission('safety.operations.read')
        )
      `);
      await q.query(`
        CREATE POLICY ${tbl}_write_v1 ON safety.${tbl}
        FOR ALL USING (
          safety.safety_has_permission('safety.rule.manage')
          OR safety.safety_has_permission('safety.protocol.manage')
          OR safety.safety_has_permission('safety.clinical.review')
          OR safety.safety_has_permission('safety.clinical.approve')
          OR safety.safety_has_permission('safety.governance.publish')
        ) WITH CHECK (
          safety.safety_has_permission('safety.rule.manage')
          OR safety.safety_has_permission('safety.protocol.manage')
          OR safety.safety_has_permission('safety.clinical.review')
          OR safety.safety_has_permission('safety.clinical.approve')
          OR safety.safety_has_permission('safety.governance.publish')
        )
      `);
    }

    // Safety Policies RLS
    await q.query(`
      CREATE POLICY safety_policies_read_v1 ON safety.safety_policies
      FOR SELECT USING (
        (active = true AND ${activeUser})
        OR ${serviceRead}
        OR safety.safety_has_permission('safety.policy.manage')
        OR safety.safety_has_permission('safety.operations.read')
      )
    `);
    await q.query(`
      CREATE POLICY safety_policies_write_v1 ON safety.safety_policies
      FOR ALL USING (safety.safety_has_permission('safety.policy.manage'))
      WITH CHECK (safety.safety_has_permission('safety.policy.manage'))
    `);

    // Governance Events RLS
    await q.query(`
      CREATE POLICY safety_governance_events_read_v1 ON safety.safety_governance_events
      FOR SELECT USING (
        ${serviceRead}
        OR safety.safety_has_permission('safety.operations.read')
        OR safety.safety_has_permission('safety.rule.manage')
        OR safety.safety_has_permission('safety.protocol.manage')
        OR safety.safety_has_permission('safety.clinical.review')
        OR safety.safety_has_permission('safety.governance.publish')
      )
    `);
    await q.query(`
      CREATE POLICY safety_governance_events_insert_v1 ON safety.safety_governance_events
      FOR INSERT WITH CHECK (
        actor_user_id = ${actorExpr}
        AND (
          safety.safety_has_permission('safety.rule.manage')
          OR safety.safety_has_permission('safety.protocol.manage')
          OR safety.safety_has_permission('safety.clinical.review')
          OR safety.safety_has_permission('safety.clinical.approve')
          OR safety.safety_has_permission('safety.governance.publish')
          OR safety.safety_has_permission('safety.policy.manage')
          OR safety.safety_has_permission('safety.operations.manage')
        )
      )
    `);

    // Assessments & Layer Results RLS
    await q.query(`
      CREATE POLICY safety_assessments_read_v1 ON safety.safety_assessments
      FOR SELECT USING (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR safety.safety_has_permission('safety.operations.read')
        OR safety.safety_has_permission('safety.operations.manage')
        OR (
          service_case_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM service_case.service_cases sc
            WHERE sc.case_id = safety_assessments.service_case_id
              AND (sc.assigned_provider_user_id = ${actorExpr} OR sc.patient_user_id = ${actorExpr})
          )
        )
      )
    `);
    await q.query(`
      CREATE POLICY safety_assessments_write_v1 ON safety.safety_assessments
      FOR ALL USING (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR safety.safety_has_permission('safety.operations.manage')
      ) WITH CHECK (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR safety.safety_has_permission('safety.operations.manage')
      )
    `);

    await q.query(`
      CREATE POLICY safety_layer_results_read_v1 ON safety.safety_layer_results
      FOR SELECT USING (
        ${serviceRead}
        OR EXISTS (
          SELECT 1 FROM safety.safety_assessments sa
          WHERE sa.assessment_id = safety_layer_results.assessment_id
            AND (
              sa.owner_user_id = ${actorExpr}
              OR safety.safety_has_permission('safety.operations.read')
              OR safety.safety_has_permission('safety.operations.manage')
            )
        )
      )
    `);
    await q.query(`
      CREATE POLICY safety_layer_results_insert_v1 ON safety.safety_layer_results
      FOR INSERT WITH CHECK (
        ${serviceRead}
        OR EXISTS (
          SELECT 1 FROM safety.safety_assessments sa
          WHERE sa.assessment_id = safety_layer_results.assessment_id
            AND (
              sa.owner_user_id = ${actorExpr}
              OR safety.safety_has_permission('safety.operations.manage')
            )
        )
      )
    `);

    // Escalations & Incidents RLS
    await q.query(`
      CREATE POLICY safety_escalations_read_v1 ON safety.safety_escalations
      FOR SELECT USING (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR safety.safety_has_permission('safety.operations.read')
        OR safety.safety_has_permission('safety.operations.manage')
      )
    `);
    await q.query(`
      CREATE POLICY safety_escalations_write_v1 ON safety.safety_escalations
      FOR ALL USING (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR safety.safety_has_permission('safety.operations.manage')
      ) WITH CHECK (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR safety.safety_has_permission('safety.operations.manage')
      )
    `);

    await q.query(`
      CREATE POLICY safety_incidents_read_v1 ON safety.safety_incidents
      FOR SELECT USING (
        reported_by = ${actorExpr}
        OR ${serviceRead}
        OR safety.safety_has_permission('safety.operations.read')
        OR safety.safety_has_permission('safety.operations.manage')
      )
    `);
    await q.query(`
      CREATE POLICY safety_incidents_write_v1 ON safety.safety_incidents
      FOR ALL USING (
        ${serviceRead}
        OR safety.safety_has_permission('safety.operations.manage')
        OR reported_by = ${actorExpr}
      ) WITH CHECK (
        ${serviceRead}
        OR safety.safety_has_permission('safety.operations.manage')
        OR reported_by = ${actorExpr}
      )
    `);

    // 11. Least-Privilege Grants for `yara_runtime`
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT USAGE ON SCHEMA safety TO yara_runtime;
          GRANT SELECT, INSERT, UPDATE, DELETE ON
            safety.safety_protocols,
            safety.safety_rules,
            safety.safety_policies,
            safety.safety_assessments,
            safety.safety_escalations,
            safety.safety_incidents
            TO yara_runtime;
          GRANT SELECT, INSERT ON
            safety.safety_governance_events,
            safety.safety_layer_results
            TO yara_runtime;
          GRANT EXECUTE ON FUNCTION safety.safety_has_permission(text) TO yara_runtime;
        END IF;
      END
      $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP SCHEMA IF EXISTS safety CASCADE`);
    const codes = [
      'safety.rule.manage',
      'safety.protocol.manage',
      'safety.clinical.review',
      'safety.clinical.approve',
      'safety.governance.publish',
      'safety.policy.manage',
      'safety.operations.read',
      'safety.operations.manage',
    ];
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN (
        SELECT permission_id FROM auth.permissions WHERE code = ANY($1::text[])
      )`,
      [codes],
    );
    await q.query(`DELETE FROM auth.permissions WHERE code = ANY($1::text[])`, [
      codes,
    ]);
  }
}
