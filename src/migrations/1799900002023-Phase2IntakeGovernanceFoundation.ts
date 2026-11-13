import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 2 — Clinical Intake Governance, Question Bank, Dynamic Questionnaires,
 * Deterministic Clinical Rules, Blind Matching Feature Store, and Additive
 * Topic/Case Representative Extensions.
 *
 * No synthetic clinical approvals, no AI execution, no parallel identity or
 * medication databases. Existing Phase 1 ServiceTopic/ServiceCase behavior is
 * preserved via `LEGACY_PHASE1` default on legacy catalog writes while all
 * Phase 2 entities enforce strict Separation of Duties & version pinning.
 */
export class Phase2IntakeGovernanceFoundation1799900002023 implements MigrationInterface {
  name = 'Phase2IntakeGovernanceFoundation1799900002023';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE SCHEMA IF NOT EXISTS intake`);

    // Helper checks live DB permission + canonical provider authority for doctors/pharmacists.
    await q.query(`
      CREATE OR REPLACE FUNCTION intake.intake_has_permission(perm_code text)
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
      CREATE OR REPLACE FUNCTION intake.prevent_immutable_mutation()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RAISE EXCEPTION 'IMMUTABLE_INTAKE_RECORD';
      END
      $$
    `);

    await q.query(`
      CREATE OR REPLACE FUNCTION intake.enforce_governance_sod()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.governance_status = 'LEGACY_PHASE1' THEN
          RETURN NEW;
        END IF;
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
        END IF;
        RETURN NEW;
      END
      $$
    `);

    // 1. Extend service_case.service_topics for Topic-Based Consultation & Governance.
    await q.query(`
      ALTER TABLE service_case.service_topics
        ADD COLUMN IF NOT EXISTS name_en varchar(200),
        ADD COLUMN IF NOT EXISTS description_fa text,
        ADD COLUMN IF NOT EXISTS description_en text,
        ADD COLUMN IF NOT EXISTS topic_scope varchar(40) NOT NULL DEFAULT 'general',
        ADD COLUMN IF NOT EXISTS service_type_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS specialty_entry_id uuid REFERENCES user_profiles.provider_catalog(entry_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS required_provider_types jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS linked_questionnaire_id uuid,
        ADD COLUMN IF NOT EXISTS allowed_document_types jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS safety_rule_config jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS eligibility_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS requires_clinical_intake boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS governance_status varchar(30) NOT NULL DEFAULT 'LEGACY_PHASE1',
        ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS submitted_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
        ADD COLUMN IF NOT EXISTS clinical_reviewed_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS clinical_approved_at timestamptz,
        ADD COLUMN IF NOT EXISTS published_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS published_at timestamptz,
        ADD COLUMN IF NOT EXISTS deprecated_at timestamptz,
        ADD COLUMN IF NOT EXISTS review_notes text,
        ADD COLUMN IF NOT EXISTS change_reason text
    `);

    await q.query(`
      ALTER TABLE service_case.service_topics
        ADD CONSTRAINT chk_service_topics_governance_status
        CHECK (governance_status IN (
          'LEGACY_PHASE1','DRAFT','SUBMITTED_FOR_REVIEW','CLINICAL_REVIEW',
          'CHANGES_REQUESTED','APPROVED','PUBLISHED','DEPRECATED','REJECTED','SUSPENDED','ARCHIVED'
        ))
    `);

    await q.query(`
      CREATE TRIGGER trg_service_topics_governance_sod
      BEFORE INSERT OR UPDATE ON service_case.service_topics
      FOR EACH ROW EXECUTE FUNCTION intake.enforce_governance_sod()
    `);

    // Allow Phase 2 topic governance permissions (in addition to service_case.catalog.manage)
    // to write/publish service_topics via RLS.
    await q.query(`
      CREATE POLICY service_topics_intake_governance_v1
      ON service_case.service_topics
      FOR ALL
      USING (
        intake.intake_has_permission('intake.topic.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.governance.publish')
      )
      WITH CHECK (
        intake.intake_has_permission('intake.topic.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.governance.publish')
      )
    `);

    // 2. Question Bank (15 required governance/clinical metadata fields)
    await q.query(`
      CREATE TABLE intake.clinical_questions (
        question_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        question_key varchar(120) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        parent_version_id uuid REFERENCES intake.clinical_questions(question_id) ON DELETE SET NULL,
        label_fa text NOT NULL CHECK (length(trim(label_fa)) > 0),
        label_en text NOT NULL CHECK (length(trim(label_en)) > 0),
        help_text_fa text,
        help_text_en text,
        question_type varchar(40) NOT NULL CHECK (question_type IN (
          'SINGLE_SELECT','MULTI_SELECT','BOOLEAN','NUMBER','SCALE','DATE','SHORT_TEXT','LONG_TEXT','STRUCTURED_GROUP'
        )),
        options jsonb NOT NULL DEFAULT '[]'::jsonb,
        special_options jsonb NOT NULL DEFAULT '{"none_of_the_above":false,"unknown":false,"declined":false}'::jsonb,
        validation_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
        sensitivity_level varchar(24) NOT NULL DEFAULT 'standard' CHECK (sensitivity_level IN ('standard','sensitive','restricted')),
        is_phi boolean NOT NULL DEFAULT true,
        clinical_category varchar(64) NOT NULL DEFAULT 'general',
        tags jsonb NOT NULL DEFAULT '[]'::jsonb,
        usage_scope varchar(40) NOT NULL DEFAULT 'topic_intake',
        retention_policy_key varchar(64) NOT NULL DEFAULT 'standard_clinical',
        ai_allowed boolean NOT NULL DEFAULT false,
        reusable boolean NOT NULL DEFAULT true,
        governance_status varchar(30) NOT NULL DEFAULT 'DRAFT' CHECK (governance_status IN (
          'DRAFT','SUBMITTED_FOR_REVIEW','CLINICAL_REVIEW','CHANGES_REQUESTED',
          'APPROVED','PUBLISHED','DEPRECATED','REJECTED','SUSPENDED','ARCHIVED'
        )),
        change_summary text NOT NULL DEFAULT '',
        change_reason text,
        review_notes text,
        created_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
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
        UNIQUE (question_key, version)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_clinical_questions_published
      ON intake.clinical_questions (question_key)
      WHERE governance_status = 'PUBLISHED'
    `);
    await q.query(`
      CREATE TRIGGER trg_clinical_questions_sod
      BEFORE INSERT OR UPDATE ON intake.clinical_questions
      FOR EACH ROW EXECUTE FUNCTION intake.enforce_governance_sod()
    `);

    // 3. Dynamic Clinical Questionnaires + Ordered Items + Deterministic Clinical Rules
    await q.query(`
      CREATE TABLE intake.clinical_questionnaires (
        questionnaire_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        questionnaire_key varchar(120) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        parent_version_id uuid REFERENCES intake.clinical_questionnaires(questionnaire_id) ON DELETE SET NULL,
        title_fa varchar(240) NOT NULL CHECK (length(trim(title_fa)) > 0),
        title_en varchar(240) NOT NULL CHECK (length(trim(title_en)) > 0),
        description_fa text,
        description_en text,
        topic_id uuid REFERENCES service_case.service_topics(topic_id) ON DELETE SET NULL,
        service_domain varchar(50) NOT NULL DEFAULT 'medical_services',
        sections jsonb NOT NULL DEFAULT '[]'::jsonb,
        clinical_safety_notices jsonb NOT NULL DEFAULT '{}'::jsonb,
        retention_policy_key varchar(64) NOT NULL DEFAULT 'standard_clinical',
        governance_status varchar(30) NOT NULL DEFAULT 'DRAFT' CHECK (governance_status IN (
          'DRAFT','SUBMITTED_FOR_REVIEW','CLINICAL_REVIEW','CHANGES_REQUESTED',
          'APPROVED','PUBLISHED','DEPRECATED','REJECTED','SUSPENDED','ARCHIVED'
        )),
        change_summary text NOT NULL DEFAULT '',
        change_reason text,
        review_notes text,
        created_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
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
        UNIQUE (questionnaire_key, version)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_clinical_questionnaires_published
      ON intake.clinical_questionnaires (questionnaire_key)
      WHERE governance_status = 'PUBLISHED'
    `);
    await q.query(`
      CREATE TRIGGER trg_clinical_questionnaires_sod
      BEFORE INSERT OR UPDATE ON intake.clinical_questionnaires
      FOR EACH ROW EXECUTE FUNCTION intake.enforce_governance_sod()
    `);

    await q.query(`
      ALTER TABLE service_case.service_topics
        ADD CONSTRAINT fk_service_topics_linked_questionnaire
        FOREIGN KEY (linked_questionnaire_id) REFERENCES intake.clinical_questionnaires(questionnaire_id) ON DELETE SET NULL
    `);

    await q.query(`
      CREATE TABLE intake.questionnaire_items (
        item_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        questionnaire_id uuid NOT NULL REFERENCES intake.clinical_questionnaires(questionnaire_id) ON DELETE CASCADE,
        question_id uuid NOT NULL REFERENCES intake.clinical_questions(question_id) ON DELETE RESTRICT,
        question_version int NOT NULL CHECK (question_version > 0),
        section_key varchar(80) NOT NULL DEFAULT 'main',
        sort_order int NOT NULL DEFAULT 0,
        required boolean NOT NULL DEFAULT false,
        visibility_rule jsonb,
        override_validation jsonb,
        UNIQUE (questionnaire_id, question_id)
      )
    `);

    await q.query(`
      CREATE TABLE intake.clinical_rules (
        rule_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        rule_key varchar(120) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        questionnaire_id uuid REFERENCES intake.clinical_questionnaires(questionnaire_id) ON DELETE CASCADE,
        topic_id uuid REFERENCES service_case.service_topics(topic_id) ON DELETE SET NULL,
        name_fa varchar(240) NOT NULL CHECK (length(trim(name_fa)) > 0),
        name_en varchar(240) NOT NULL CHECK (length(trim(name_en)) > 0),
        rule_type varchar(40) NOT NULL CHECK (rule_type IN (
          'VISIBILITY','REQUIRED_OVERRIDE','SAFETY_FLAG','EMERGENCY_REDIRECT',
          'PROVIDER_ELIGIBILITY','DOCUMENT_REQUIREMENT','COMPATIBILITY_CHECK','TRIAGE_ADVICE'
        )),
        priority int NOT NULL DEFAULT 100,
        condition_ast jsonb NOT NULL CHECK (jsonb_typeof(condition_ast) = 'object'),
        effect_payload jsonb NOT NULL CHECK (jsonb_typeof(effect_payload) = 'object'),
        governance_status varchar(30) NOT NULL DEFAULT 'DRAFT' CHECK (governance_status IN (
          'DRAFT','SUBMITTED_FOR_REVIEW','CLINICAL_REVIEW','CHANGES_REQUESTED',
          'APPROVED','PUBLISHED','DEPRECATED','REJECTED','SUSPENDED','ARCHIVED'
        )),
        change_summary text NOT NULL DEFAULT '',
        change_reason text,
        review_notes text,
        created_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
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
      CREATE UNIQUE INDEX uq_clinical_rules_published
      ON intake.clinical_rules (rule_key)
      WHERE governance_status = 'PUBLISHED'
    `);
    await q.query(`
      CREATE TRIGGER trg_clinical_rules_sod
      BEFORE INSERT OR UPDATE ON intake.clinical_rules
      FOR EACH ROW EXECUTE FUNCTION intake.enforce_governance_sod()
    `);

    // 4. Immutable Governance Audit Trail
    await q.query(`
      CREATE TABLE intake.governance_events (
        event_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        entity_type varchar(40) NOT NULL CHECK (entity_type IN ('QUESTION','QUESTIONNAIRE','RULE','TOPIC')),
        entity_id uuid NOT NULL,
        entity_key varchar(120) NOT NULL,
        entity_version int NOT NULL,
        from_status varchar(30),
        to_status varchar(30) NOT NULL,
        actor_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actor_role varchar(40) NOT NULL,
        reason text NOT NULL DEFAULT '',
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_intake_governance_events_entity
      ON intake.governance_events (entity_type, entity_id, created_at DESC)
    `);
    await q.query(`
      CREATE TRIGGER trg_intake_governance_events_immutable
      BEFORE UPDATE OR DELETE ON intake.governance_events
      FOR EACH ROW EXECUTE FUNCTION intake.prevent_immutable_mutation()
    `);

    // 5. Domain 3: Blind Matching Feature Store (NO direct PII / NO clinical free-text)
    await q.query(`
      CREATE TABLE intake.matching_feature_profiles (
        profile_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        pseudonym_id varchar(64) NOT NULL,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actual_patient_id uuid REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT,
        requester_type varchar(20) NOT NULL CHECK (requester_type IN ('self','representative')),
        representative_relationship_id uuid,
        age_band varchar(24),
        biological_sex_category varchar(24),
        physical_country_code varchar(8) NOT NULL CHECK (length(trim(physical_country_code)) BETWEEN 2 AND 8),
        preferred_language varchar(12) NOT NULL DEFAULT 'fa',
        service_modality varchar(32) NOT NULL CHECK (service_modality IN (
          'text_consultation','phone_consultation','video_consultation','in_person','unsure'
        )),
        urgency_level varchar(24) NOT NULL DEFAULT 'routine' CHECK (urgency_level IN ('emergency_flagged','urgent','routine')),
        safety_screen_result varchar(24) NOT NULL DEFAULT 'clear' CHECK (safety_screen_result IN ('clear','red_flag_warning','emergency_blocked')),
        topic_id uuid REFERENCES service_case.service_topics(topic_id) ON DELETE SET NULL,
        topic_unsure boolean NOT NULL DEFAULT false,
        target_provider_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        provenance_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
        compatibility_result jsonb NOT NULL DEFAULT '{}'::jsonb,
        service_case_id uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_matching_feature_profiles_owner
      ON intake.matching_feature_profiles (owner_user_id, created_at DESC)
    `);

    // 6. Domain 2: Version-Pinned Clinical Intake Sessions, Encrypted Answers & Immutable Answer Revisions
    await q.query(`
      CREATE TABLE intake.intake_sessions (
        session_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        matching_profile_id uuid NOT NULL REFERENCES intake.matching_feature_profiles(profile_id) ON DELETE RESTRICT,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actual_patient_id uuid REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT,
        topic_id uuid REFERENCES service_case.service_topics(topic_id) ON DELETE SET NULL,
        pinned_questionnaire_id uuid REFERENCES intake.clinical_questionnaires(questionnaire_id) ON DELETE RESTRICT,
        pinned_questionnaire_version int,
        pinned_schema_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
        status varchar(30) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN (
          'IN_PROGRESS','SUBMITTED','LOCKED','EMERGENCY_STOPPED','EXPIRED'
        )),
        last_step_key varchar(80),
        idempotency_key varchar(128),
        safety_evaluation jsonb NOT NULL DEFAULT '{}'::jsonb,
        ai_execution_mode varchar(32) NOT NULL DEFAULT 'DISABLED_DETERMINISTIC_ONLY' CHECK (ai_execution_mode = 'DISABLED_DETERMINISTIC_ONLY'),
        row_version int NOT NULL DEFAULT 1 CHECK (row_version > 0),
        started_at timestamptz NOT NULL DEFAULT now(),
        submitted_at timestamptz,
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_intake_sessions_idempotency
      ON intake.intake_sessions (owner_user_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL
    `);
    await q.query(`
      CREATE INDEX ix_intake_sessions_owner_status
      ON intake.intake_sessions (owner_user_id, status, updated_at DESC)
    `);

    await q.query(`
      CREATE TABLE intake.intake_answers (
        answer_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        session_id uuid NOT NULL REFERENCES intake.intake_sessions(session_id) ON DELETE CASCADE,
        question_id uuid NOT NULL REFERENCES intake.clinical_questions(question_id) ON DELETE RESTRICT,
        question_key varchar(120) NOT NULL,
        question_version int NOT NULL CHECK (question_version > 0),
        answer_status varchar(30) NOT NULL CHECK (answer_status IN (
          'ANSWERED','NONE_OF_THE_ABOVE','UNKNOWN','NOT_ANSWERED','DECLINED'
        )),
        value_encrypted text,
        provenance_type varchar(32) NOT NULL DEFAULT 'patient_reported' CHECK (provenance_type IN (
          'patient_reported','representative_reported','system_derived'
        )),
        current_revision_no int NOT NULL DEFAULT 1 CHECK (current_revision_no > 0),
        updated_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (session_id, question_id),
        CHECK (answer_status <> 'ANSWERED' OR value_encrypted IS NOT NULL)
      )
    `);

    await q.query(`
      CREATE TABLE intake.intake_answer_revisions (
        revision_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        answer_id uuid NOT NULL REFERENCES intake.intake_answers(answer_id) ON DELETE CASCADE,
        session_id uuid NOT NULL REFERENCES intake.intake_sessions(session_id) ON DELETE CASCADE,
        question_id uuid NOT NULL REFERENCES intake.clinical_questions(question_id) ON DELETE RESTRICT,
        question_version int NOT NULL CHECK (question_version > 0),
        revision_no int NOT NULL CHECK (revision_no > 0),
        answer_status varchar(30) NOT NULL CHECK (answer_status IN (
          'ANSWERED','NONE_OF_THE_ABOVE','UNKNOWN','NOT_ANSWERED','DECLINED'
        )),
        value_encrypted text,
        provenance_type varchar(32) NOT NULL DEFAULT 'patient_reported' CHECK (provenance_type IN (
          'patient_reported','representative_reported','system_derived'
        )),
        change_reason text,
        changed_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (answer_id, revision_no)
      )
    `);
    await q.query(`
      CREATE TRIGGER trg_intake_answer_revisions_immutable
      BEFORE UPDATE OR DELETE ON intake.intake_answer_revisions
      FOR EACH ROW EXECUTE FUNCTION intake.prevent_immutable_mutation()
    `);

    // 7. Extend service_case.service_cases for representative/actual-patient, physical country & intake links.
    await q.query(`
      ALTER TABLE service_case.service_cases
        ALTER COLUMN patient_user_id DROP NOT NULL,
        ADD COLUMN IF NOT EXISTS actual_patient_id uuid REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS requester_type varchar(20) NOT NULL DEFAULT 'self',
        ADD COLUMN IF NOT EXISTS representative_relationship_id uuid,
        ADD COLUMN IF NOT EXISTS physical_country_code varchar(8),
        ADD COLUMN IF NOT EXISTS target_provider_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS intake_session_id uuid REFERENCES intake.intake_sessions(session_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS matching_profile_id uuid REFERENCES intake.matching_feature_profiles(profile_id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS safety_disposition jsonb
    `);
    await q.query(`
      ALTER TABLE service_case.service_cases
        ADD CONSTRAINT chk_service_cases_requester_type CHECK (requester_type IN ('self','representative')),
        ADD CONSTRAINT chk_service_cases_patient_subject CHECK (patient_user_id IS NOT NULL OR actual_patient_id IS NOT NULL)
    `);

    await q.query(`
      ALTER TABLE intake.matching_feature_profiles
        ADD CONSTRAINT fk_matching_profile_service_case
        FOREIGN KEY (service_case_id) REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL
    `);

    // Update provider mutation boundary & RLS to support both verified pharmacists & doctors
    // and handle representative/dependent cases where patient_user_id may be null (owner_user_id holds consent).
    await q.query(`
      CREATE OR REPLACE FUNCTION service_case.provider_mutation_boundary()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $function$
      DECLARE actor uuid := NULLIF(current_setting('app.user_id',true),'')::uuid; grants int; grant_ids uuid[];
      BEGIN
        IF actor IS NULL OR actor IS DISTINCT FROM OLD.assigned_provider_user_id THEN RETURN NEW; END IF;
        IF (to_jsonb(NEW)-ARRAY['status','version','updated_at','first_response_at','first_response_due_at','final_answer_due_at','patient_reply_due_at','sla_warning_at','follow_up_count','chat_started_at','chat_expires_at','resolved_at','final_answer_message_id','referral_id','last_provider_response_at','response_cycle_due_at'])
           IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','updated_at','first_response_at','first_response_due_at','final_answer_due_at','patient_reply_due_at','sla_warning_at','follow_up_count','chat_started_at','chat_expires_at','resolved_at','final_answer_message_id','referral_id','last_provider_response_at','response_cycle_due_at']) THEN
          RAISE EXCEPTION 'PROVIDER_CANNOT_CHANGE_CASE_AUTHORITY';
        END IF;
        IF OLD.status NOT IN ('accepted','in_consultation','awaiting_patient') OR
          (NEW.status<>OLD.status AND NEW.status NOT IN ('in_consultation','awaiting_patient','answered','referred')) THEN
          RAISE EXCEPTION 'PROVIDER_CASE_TRANSITION_DENIED';
        END IF;
        IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.user_id=actor AND u.role IN ('pharmacist','doctor') AND u.status='active') THEN RAISE EXCEPTION 'ACTIVE_PROVIDER_ACCOUNT_REQUIRED'; END IF;
        IF (SELECT count(*) FROM service_case.service_policies sp WHERE sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true AND (sp.effective_from IS NULL OR sp.effective_from<=clock_timestamp()))<>1 THEN
          RAISE EXCEPTION 'CONSENT_POLICY_MISSING_OR_AMBIGUOUS';
        END IF;
        SELECT count(*),array_agg(consent_id) INTO grants,grant_ids FROM (
          SELECT cc.consent_id FROM service_case.case_consents cc
          JOIN service_case.service_policies sp ON sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true
            AND (sp.effective_from IS NULL OR sp.effective_from<=now())
            AND cc.policy_version=sp.config->>'policy_version'
          WHERE cc.case_id=OLD.case_id AND cc.patient_user_id=COALESCE(OLD.patient_user_id, OLD.owner_user_id)
            AND cc.status='granted' AND cc.revoked_at IS NULL AND cc.granted_at<=now() AND cc.expires_at>now()
            AND cc.approved_purpose_version=cc.policy_version
            AND cc.consent_text_version=sp.config->'approved_purposes'->cc.purpose->>'text_version'
            AND sp.config->'clinical_operation_scopes'->>'messages'=ANY(cc.scopes)
            AND (sp.config->'approved_purposes'->cc.purpose->'scopes') ? (sp.config->'clinical_operation_scopes'->>'messages')
            AND NOT EXISTS(SELECT 1 FROM unnest(cc.scopes) scope WHERE scope ~* 'health.?record' OR NOT (sp.config->'approved_purposes'->cc.purpose->'scopes') ? scope)
          FOR SHARE OF cc,sp
        ) live;
        IF grants<>1 THEN RAISE EXCEPTION 'CURRENT_CASE_SCOPED_CONSENT_REQUIRED'; END IF;
        IF NOT EXISTS(SELECT 1 FROM service_case.case_consents cc
          WHERE cc.consent_id=ANY(grant_ids)
            AND cc.status='granted' AND cc.revoked_at IS NULL
            AND cc.granted_at<=clock_timestamp() AND cc.expires_at>clock_timestamp()
            AND cc.policy_version=(SELECT sp.config->>'policy_version' FROM service_case.service_policies sp WHERE sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true AND (sp.effective_from IS NULL OR sp.effective_from<=clock_timestamp()))) THEN
          RAISE EXCEPTION 'CURRENT_CASE_SCOPED_CONSENT_REQUIRED';
        END IF;
        RETURN NEW;
      END
      $function$
    `);

    await q.query(
      `DROP POLICY IF EXISTS service_cases_provider_update ON service_case.service_cases`,
    );
    await q.query(`
      CREATE POLICY service_cases_provider_update ON service_case.service_cases
      FOR UPDATE
      USING (
        assigned_provider_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        AND EXISTS (
          SELECT 1 FROM auth.users u
          WHERE u.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND u.status = 'active'
            AND u.role IN ('pharmacist', 'doctor')
        )
      )
      WITH CHECK (
        assigned_provider_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        AND EXISTS (
          SELECT 1 FROM auth.users u
          WHERE u.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND u.status = 'active'
            AND u.role IN ('pharmacist', 'doctor')
        )
      )
    `);

    // 8. Row-Level Security (FORCE) on all intake tables
    const allIntakeTables = [
      'clinical_questions',
      'clinical_questionnaires',
      'questionnaire_items',
      'clinical_rules',
      'governance_events',
      'matching_feature_profiles',
      'intake_sessions',
      'intake_answers',
      'intake_answer_revisions',
    ];
    for (const t of allIntakeTables) {
      await q.query(`ALTER TABLE intake.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE intake.${t} FORCE ROW LEVEL SECURITY`);
    }

    const actorExpr = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
    const activeUser = `EXISTS (SELECT 1 FROM auth.users u WHERE u.user_id = ${actorExpr} AND u.status = 'active')`;
    const serviceRead = `NULLIF(current_setting('app.rls_service', true), '') IN ('pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine')`;

    // Catalog / Governance tables
    await q.query(`
      CREATE POLICY clinical_questions_read_v1 ON intake.clinical_questions
      FOR SELECT USING (
        (governance_status = 'PUBLISHED' AND ${activeUser})
        OR ${serviceRead}
        OR intake.intake_has_permission('intake.question.manage')
        OR intake.intake_has_permission('intake.questionnaire.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
        OR intake.intake_has_permission('intake.audit.read')
      )
    `);
    await q.query(`
      CREATE POLICY clinical_questions_write_v1 ON intake.clinical_questions
      FOR ALL USING (
        intake.intake_has_permission('intake.question.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
      ) WITH CHECK (
        intake.intake_has_permission('intake.question.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
      )
    `);

    await q.query(`
      CREATE POLICY clinical_questionnaires_read_v1 ON intake.clinical_questionnaires
      FOR SELECT USING (
        (governance_status = 'PUBLISHED' AND ${activeUser})
        OR ${serviceRead}
        OR intake.intake_has_permission('intake.questionnaire.manage')
        OR intake.intake_has_permission('intake.topic.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
        OR intake.intake_has_permission('intake.audit.read')
      )
    `);
    await q.query(`
      CREATE POLICY clinical_questionnaires_write_v1 ON intake.clinical_questionnaires
      FOR ALL USING (
        intake.intake_has_permission('intake.questionnaire.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
      ) WITH CHECK (
        intake.intake_has_permission('intake.questionnaire.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
      )
    `);

    await q.query(`
      CREATE POLICY questionnaire_items_read_v1 ON intake.questionnaire_items
      FOR SELECT USING (
        EXISTS (
          SELECT 1 FROM intake.clinical_questionnaires qn
          WHERE qn.questionnaire_id = questionnaire_items.questionnaire_id
            AND (
              (qn.governance_status = 'PUBLISHED' AND ${activeUser})
              OR ${serviceRead}
              OR intake.intake_has_permission('intake.questionnaire.manage')
              OR intake.intake_has_permission('intake.clinical.review')
              OR intake.intake_has_permission('intake.clinical.approve')
              OR intake.intake_has_permission('intake.governance.publish')
            )
        )
      )
    `);
    await q.query(`
      CREATE POLICY questionnaire_items_write_v1 ON intake.questionnaire_items
      FOR ALL USING (
        intake.intake_has_permission('intake.questionnaire.manage')
        OR intake.intake_has_permission('intake.governance.publish')
      ) WITH CHECK (
        intake.intake_has_permission('intake.questionnaire.manage')
        OR intake.intake_has_permission('intake.governance.publish')
      )
    `);

    await q.query(`
      CREATE POLICY clinical_rules_read_v1 ON intake.clinical_rules
      FOR SELECT USING (
        (governance_status = 'PUBLISHED' AND ${activeUser})
        OR ${serviceRead}
        OR intake.intake_has_permission('intake.rule.manage')
        OR intake.intake_has_permission('intake.questionnaire.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
        OR intake.intake_has_permission('intake.audit.read')
      )
    `);
    await q.query(`
      CREATE POLICY clinical_rules_write_v1 ON intake.clinical_rules
      FOR ALL USING (
        intake.intake_has_permission('intake.rule.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
      ) WITH CHECK (
        intake.intake_has_permission('intake.rule.manage')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
      )
    `);

    await q.query(`
      CREATE POLICY governance_events_read_v1 ON intake.governance_events
      FOR SELECT USING (
        ${serviceRead}
        OR intake.intake_has_permission('intake.audit.read')
        OR intake.intake_has_permission('intake.clinical.review')
        OR intake.intake_has_permission('intake.clinical.approve')
        OR intake.intake_has_permission('intake.governance.publish')
      )
    `);
    await q.query(`
      CREATE POLICY governance_events_insert_v1 ON intake.governance_events
      FOR INSERT WITH CHECK (
        actor_user_id = ${actorExpr}
        AND (
          intake.intake_has_permission('intake.question.manage')
          OR intake.intake_has_permission('intake.questionnaire.manage')
          OR intake.intake_has_permission('intake.topic.manage')
          OR intake.intake_has_permission('intake.rule.manage')
          OR intake.intake_has_permission('intake.clinical.review')
          OR intake.intake_has_permission('intake.clinical.approve')
          OR intake.intake_has_permission('intake.governance.publish')
        )
      )
    `);

    // Patient/Session scoped intake & matching tables
    await q.query(`
      CREATE POLICY matching_profiles_owner_v1 ON intake.matching_feature_profiles
      FOR ALL USING (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR intake.intake_has_permission('intake.audit.read')
      ) WITH CHECK (
        owner_user_id = ${actorExpr}
      )
    `);

    await q.query(`
      CREATE POLICY intake_sessions_actor_v1 ON intake.intake_sessions
      FOR SELECT USING (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR intake.intake_has_permission('intake.audit.read')
        OR (
          case_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM service_case.service_cases sc
            WHERE sc.case_id = intake_sessions.case_id
              AND (sc.assigned_provider_user_id = ${actorExpr} OR sc.patient_user_id = ${actorExpr})
          )
        )
      )
    `);
    await q.query(`
      CREATE POLICY intake_sessions_owner_write_v1 ON intake.intake_sessions
      FOR INSERT WITH CHECK (owner_user_id = ${actorExpr})
    `);
    await q.query(`
      CREATE POLICY intake_sessions_owner_update_v1 ON intake.intake_sessions
      FOR UPDATE USING (owner_user_id = ${actorExpr})
      WITH CHECK (owner_user_id = ${actorExpr})
    `);

    await q.query(`
      CREATE POLICY intake_answers_actor_v1 ON intake.intake_answers
      FOR SELECT USING (
        ${serviceRead}
        OR EXISTS (
          SELECT 1 FROM intake.intake_sessions s
          LEFT JOIN service_case.service_cases sc ON sc.case_id = s.case_id
          WHERE s.session_id = intake_answers.session_id
            AND (
              s.owner_user_id = ${actorExpr}
              OR sc.patient_user_id = ${actorExpr}
              OR sc.assigned_provider_user_id = ${actorExpr}
            )
        )
      )
    `);
    await q.query(`
      CREATE POLICY intake_answers_owner_write_v1 ON intake.intake_answers
      FOR ALL USING (
        EXISTS (
          SELECT 1 FROM intake.intake_sessions s
          WHERE s.session_id = intake_answers.session_id
            AND s.owner_user_id = ${actorExpr}
        )
      ) WITH CHECK (
        updated_by = ${actorExpr}
        AND EXISTS (
          SELECT 1 FROM intake.intake_sessions s
          WHERE s.session_id = intake_answers.session_id
            AND s.owner_user_id = ${actorExpr}
        )
      )
    `);

    await q.query(`
      CREATE POLICY intake_answer_revisions_read_v1 ON intake.intake_answer_revisions
      FOR SELECT USING (
        ${serviceRead}
        OR intake.intake_has_permission('intake.audit.read')
        OR EXISTS (
          SELECT 1 FROM intake.intake_sessions s
          LEFT JOIN service_case.service_cases sc ON sc.case_id = s.case_id
          WHERE s.session_id = intake_answer_revisions.session_id
            AND (
              s.owner_user_id = ${actorExpr}
              OR sc.patient_user_id = ${actorExpr}
              OR sc.assigned_provider_user_id = ${actorExpr}
            )
        )
      )
    `);
    await q.query(`
      CREATE POLICY intake_answer_revisions_insert_v1 ON intake.intake_answer_revisions
      FOR INSERT WITH CHECK (
        changed_by = ${actorExpr}
        AND EXISTS (
          SELECT 1 FROM intake.intake_sessions s
          WHERE s.session_id = intake_answer_revisions.session_id
            AND s.owner_user_id = ${actorExpr}
        )
      )
    `);

    // Grant usage/DML for non-superuser runtime role if present
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT USAGE ON SCHEMA intake TO yara_runtime;
          GRANT SELECT, INSERT, UPDATE, DELETE ON
            intake.clinical_questions,
            intake.clinical_questionnaires,
            intake.questionnaire_items,
            intake.clinical_rules,
            intake.matching_feature_profiles,
            intake.intake_sessions,
            intake.intake_answers
            TO yara_runtime;
          GRANT SELECT, INSERT ON
            intake.governance_events,
            intake.intake_answer_revisions
            TO yara_runtime;
          GRANT EXECUTE ON FUNCTION intake.intake_has_permission(text) TO yara_runtime;
        END IF;
      END
      $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP POLICY IF EXISTS service_cases_provider_update ON service_case.service_cases`,
    );
    await q.query(`
      CREATE POLICY service_cases_provider_update ON service_case.service_cases
      FOR UPDATE
      USING (
        assigned_provider_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        AND EXISTS (
          SELECT 1 FROM auth.users u
          WHERE u.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND u.status = 'active'
            AND u.role = 'pharmacist'
        )
      )
      WITH CHECK (
        assigned_provider_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        AND EXISTS (
          SELECT 1 FROM auth.users u
          WHERE u.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND u.status = 'active'
            AND u.role = 'pharmacist'
        )
      )
    `);

    await q.query(`
      CREATE OR REPLACE FUNCTION service_case.provider_mutation_boundary()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $function$
      DECLARE actor uuid := NULLIF(current_setting('app.user_id',true),'')::uuid; grants int; grant_ids uuid[];
      BEGIN
        IF actor IS NULL OR actor IS DISTINCT FROM OLD.assigned_provider_user_id THEN RETURN NEW; END IF;
        IF (to_jsonb(NEW)-ARRAY['status','version','updated_at','first_response_at','first_response_due_at','final_answer_due_at','patient_reply_due_at','sla_warning_at','follow_up_count','chat_started_at','chat_expires_at','resolved_at','final_answer_message_id','referral_id','last_provider_response_at','response_cycle_due_at'])
           IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','updated_at','first_response_at','first_response_due_at','final_answer_due_at','patient_reply_due_at','sla_warning_at','follow_up_count','chat_started_at','chat_expires_at','resolved_at','final_answer_message_id','referral_id','last_provider_response_at','response_cycle_due_at']) THEN
          RAISE EXCEPTION 'PROVIDER_CANNOT_CHANGE_CASE_AUTHORITY';
        END IF;
        IF OLD.status NOT IN ('accepted','in_consultation','awaiting_patient') OR
          (NEW.status<>OLD.status AND NEW.status NOT IN ('in_consultation','awaiting_patient','answered','referred')) THEN
          RAISE EXCEPTION 'PROVIDER_CASE_TRANSITION_DENIED';
        END IF;
        IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.user_id=actor AND u.role='pharmacist' AND u.status='active') THEN RAISE EXCEPTION 'ACTIVE_PROVIDER_ACCOUNT_REQUIRED'; END IF;
        IF (SELECT count(*) FROM service_case.service_policies sp WHERE sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true AND (sp.effective_from IS NULL OR sp.effective_from<=clock_timestamp()))<>1 THEN
          RAISE EXCEPTION 'CONSENT_POLICY_MISSING_OR_AMBIGUOUS';
        END IF;
        SELECT count(*),array_agg(consent_id) INTO grants,grant_ids FROM (
          SELECT cc.consent_id FROM service_case.case_consents cc
          JOIN service_case.service_policies sp ON sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true
            AND (sp.effective_from IS NULL OR sp.effective_from<=now())
            AND cc.policy_version=sp.config->>'policy_version'
          WHERE cc.case_id=OLD.case_id AND cc.patient_user_id=OLD.patient_user_id
            AND cc.status='granted' AND cc.revoked_at IS NULL AND cc.granted_at<=now() AND cc.expires_at>now()
            AND cc.approved_purpose_version=cc.policy_version
            AND cc.consent_text_version=sp.config->'approved_purposes'->cc.purpose->>'text_version'
            AND sp.config->'clinical_operation_scopes'->>'messages'=ANY(cc.scopes)
            AND (sp.config->'approved_purposes'->cc.purpose->'scopes') ? (sp.config->'clinical_operation_scopes'->>'messages')
            AND NOT EXISTS(SELECT 1 FROM unnest(cc.scopes) scope WHERE scope ~* 'health.?record' OR NOT (sp.config->'approved_purposes'->cc.purpose->'scopes') ? scope)
          FOR SHARE OF cc,sp
        ) live;
        IF grants<>1 THEN RAISE EXCEPTION 'CURRENT_CASE_SCOPED_CONSENT_REQUIRED'; END IF;
        IF NOT EXISTS(SELECT 1 FROM service_case.case_consents cc
          WHERE cc.consent_id=ANY(grant_ids)
            AND cc.status='granted' AND cc.revoked_at IS NULL
            AND cc.granted_at<=clock_timestamp() AND cc.expires_at>clock_timestamp()
            AND cc.policy_version=(SELECT sp.config->>'policy_version' FROM service_case.service_policies sp WHERE sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true AND (sp.effective_from IS NULL OR sp.effective_from<=clock_timestamp()))) THEN
          RAISE EXCEPTION 'CURRENT_CASE_SCOPED_CONSENT_REQUIRED';
        END IF;
        RETURN NEW;
      END
      $function$
    `);

    await q.query(
      `ALTER TABLE intake.matching_feature_profiles DROP CONSTRAINT IF EXISTS fk_matching_profile_service_case`,
    );
    await q.query(`
      ALTER TABLE service_case.service_cases
        DROP CONSTRAINT IF EXISTS chk_service_cases_patient_subject,
        DROP CONSTRAINT IF EXISTS chk_service_cases_requester_type,
        DROP COLUMN IF EXISTS safety_disposition,
        DROP COLUMN IF EXISTS matching_profile_id,
        DROP COLUMN IF EXISTS intake_session_id,
        DROP COLUMN IF EXISTS target_provider_user_id,
        DROP COLUMN IF EXISTS physical_country_code,
        DROP COLUMN IF EXISTS representative_relationship_id,
        DROP COLUMN IF EXISTS requester_type,
        DROP COLUMN IF EXISTS actual_patient_id,
        ALTER COLUMN patient_user_id SET NOT NULL
    `);

    await q.query(
      `DROP POLICY IF EXISTS service_topics_intake_governance_v1 ON service_case.service_topics`,
    );
    await q.query(
      `DROP TRIGGER IF EXISTS trg_service_topics_governance_sod ON service_case.service_topics`,
    );
    await q.query(
      `ALTER TABLE service_case.service_topics DROP CONSTRAINT IF EXISTS fk_service_topics_linked_questionnaire`,
    );
    await q.query(
      `ALTER TABLE service_case.service_topics DROP CONSTRAINT IF EXISTS chk_service_topics_governance_status`,
    );
    await q.query(`
      ALTER TABLE service_case.service_topics
        DROP COLUMN IF EXISTS change_reason,
        DROP COLUMN IF EXISTS review_notes,
        DROP COLUMN IF EXISTS deprecated_at,
        DROP COLUMN IF EXISTS published_at,
        DROP COLUMN IF EXISTS published_by,
        DROP COLUMN IF EXISTS clinical_approved_at,
        DROP COLUMN IF EXISTS clinical_reviewed_by,
        DROP COLUMN IF EXISTS submitted_at,
        DROP COLUMN IF EXISTS submitted_by,
        DROP COLUMN IF EXISTS created_by,
        DROP COLUMN IF EXISTS governance_status,
        DROP COLUMN IF EXISTS requires_clinical_intake,
        DROP COLUMN IF EXISTS eligibility_rules,
        DROP COLUMN IF EXISTS safety_rule_config,
        DROP COLUMN IF EXISTS allowed_document_types,
        DROP COLUMN IF EXISTS linked_questionnaire_id,
        DROP COLUMN IF EXISTS required_provider_types,
        DROP COLUMN IF EXISTS specialty_entry_id,
        DROP COLUMN IF EXISTS service_type_keys,
        DROP COLUMN IF EXISTS topic_scope,
        DROP COLUMN IF EXISTS description_en,
        DROP COLUMN IF EXISTS description_fa,
        DROP COLUMN IF EXISTS name_en
    `);

    await q.query(`DROP TABLE IF EXISTS intake.intake_answer_revisions`);
    await q.query(`DROP TABLE IF EXISTS intake.intake_answers`);
    await q.query(`DROP TABLE IF EXISTS intake.intake_sessions`);
    await q.query(`DROP TABLE IF EXISTS intake.matching_feature_profiles`);
    await q.query(`DROP TABLE IF EXISTS intake.governance_events`);
    await q.query(`DROP TABLE IF EXISTS intake.clinical_rules`);
    await q.query(`DROP TABLE IF EXISTS intake.questionnaire_items`);
    await q.query(`DROP TABLE IF EXISTS intake.clinical_questionnaires`);
    await q.query(`DROP TABLE IF EXISTS intake.clinical_questions`);
    await q.query(`DROP FUNCTION IF EXISTS intake.enforce_governance_sod()`);
    await q.query(
      `DROP FUNCTION IF EXISTS intake.prevent_immutable_mutation()`,
    );
    await q.query(`DROP FUNCTION IF EXISTS intake.intake_has_permission(text)`);
    await q.query(`DROP SCHEMA IF EXISTS intake`);
  }
}
