import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 3 — Matching Engine & Unified Provider Availability (`care_matching` schema):
 *  - Policy-driven Doctor vs Pharmacist separation (`IR` active jurisdiction only)
 *  - Shared Provider Operational Profiles, Availability Windows, Slots & Non-double-booking SlotReservations
 *  - CareRequest -> MatchingRun -> CareMatchCandidate -> CareMatchOffer -> CareAssignment
 *  - Sequential Allocation concurrency guarantee (`uq_care_match_offers_active_request`)
 *  - Blind-processing domain boundaries & non-PHI Transactional Domain Outbox
 *  - FORCE ROW LEVEL SECURITY + least-privilege `yara_runtime` grants
 */
export class Phase3MatchingEngineAndAvailability1799900002028 implements MigrationInterface {
  name = 'Phase3MatchingEngineAndAvailability1799900002028';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE SCHEMA IF NOT EXISTS care_matching`);

    // 1. Jurisdiction Policy Distinction on `intake.supported_countries`
    // Catalog presence (all countries) vs active Phase 3 matching/safety service jurisdiction (`IR` only)
    await q.query(`
      ALTER TABLE intake.supported_countries
      ADD COLUMN IF NOT EXISTS phase3_jurisdiction_active boolean NOT NULL DEFAULT false
    `);
    await q.query(`
      UPDATE intake.supported_countries
      SET phase3_jurisdiction_active = (country_code = 'IR')
    `);

    // 2. Permissions & RBAC
    const perms: Array<[string, string[]]> = [
      ['matching.policy.manage', ['admin', 'super_admin']],
      ['matching.operations.read', ['admin', 'super_admin']],
      ['matching.operations.manage', ['admin', 'super_admin']],
      ['provider.matching.work', ['doctor', 'pharmacist']],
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

    // 3. Helper functions (live authority check + advisory lock keys)
    await q.query(`
      CREATE OR REPLACE FUNCTION care_matching.matching_has_permission(perm_code text)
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
      CREATE OR REPLACE FUNCTION care_matching.request_lock_key(req_id uuid)
      RETURNS bigint
      LANGUAGE sql
      IMMUTABLE
      AS $$
        SELECT hashtext('care_request:' || req_id::text)::bigint
      $$
    `);

    await q.query(`
      CREATE OR REPLACE FUNCTION care_matching.slot_lock_key(slot_id uuid)
      RETURNS bigint
      LANGUAGE sql
      IMMUTABLE
      AS $$
        SELECT hashtext('care_slot:' || slot_id::text)::bigint
      $$
    `);

    // 4. Separate Provider-Type Matching Policies (`doctor` vs `pharmacist`, `IR` only active)
    await q.query(`
      CREATE TABLE care_matching.matching_policies (
        policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        policy_key varchar(64) NOT NULL,
        provider_type varchar(24) NOT NULL CHECK (provider_type IN ('doctor','pharmacist')),
        country_code varchar(8) NOT NULL DEFAULT 'IR',
        version int NOT NULL CHECK (version > 0),
        active boolean NOT NULL DEFAULT false,
        allocation_mode varchar(24) NOT NULL DEFAULT 'SEQUENTIAL' CHECK (allocation_mode = 'SEQUENTIAL'),
        ai_execution_mode varchar(32) NOT NULL DEFAULT 'DISABLED_DETERMINISTIC_ONLY' CHECK (ai_execution_mode = 'DISABLED_DETERMINISTIC_ONLY'),
        config jsonb NOT NULL,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        approved_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        approved_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (policy_key, provider_type, country_code, version),
        CHECK (approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_matching_policies_one_active
      ON care_matching.matching_policies (provider_type, country_code)
      WHERE active = true
    `);

    await q.query(
      `INSERT INTO care_matching.matching_policies (
         policy_key, provider_type, country_code, version, active, allocation_mode, ai_execution_mode, config
       ) VALUES
       ('ir_doctor_matching_v1', 'doctor', 'IR', 1, true, 'SEQUENTIAL', 'DISABLED_DETERMINISTIC_ONLY', $1::jsonb),
       ('ir_pharmacist_matching_v1', 'pharmacist', 'IR', 1, true, 'SEQUENTIAL', 'DISABLED_DETERMINISTIC_ONLY', $2::jsonb)
       ON CONFLICT (policy_key, provider_type, country_code, version) DO NOTHING`,
      [
        JSON.stringify({
          active_jurisdiction: true,
          cross_border_enabled: false,
          timezone: 'Asia/Tehran',
          offer_ttl_minutes: 10,
          patient_confirm_ttl_minutes: 10,
          shortlist_ttl_minutes: 30,
          max_sequential_attempts: 5,
          shortlist_max_size: 5,
          require_patient_confirmation_on_instant: true,
          direct_selection_enabled: true,
          shortlist_enabled: true,
          allowed_modalities: [
            'text_consultation',
            'phone_consultation',
            'video_consultation',
          ],
          require_specialty_alignment_when_specified: true,
          weights: {
            specialty_match_weight: 35,
            qualification_match_weight: 20,
            continuity_weight: 15,
            availability_immediacy_weight: 15,
            load_balance_weight: 10,
            preference_language_weight: 5,
          },
          fairness_rules: {
            no_sponsored_placement: true,
            new_provider_cold_start_boost: 5,
            fatigue_penalty_per_recent_offer: 3,
          },
        }),
        JSON.stringify({
          active_jurisdiction: true,
          cross_border_enabled: false,
          timezone: 'Asia/Tehran',
          offer_ttl_minutes: 10,
          patient_confirm_ttl_minutes: 10,
          shortlist_ttl_minutes: 30,
          max_sequential_attempts: 5,
          shortlist_max_size: 5,
          require_patient_confirmation_on_instant: true,
          direct_selection_enabled: true,
          shortlist_enabled: true,
          allowed_modalities: ['text_consultation', 'phone_consultation'],
          require_specialty_alignment_when_specified: false,
          weights: {
            specialty_match_weight: 25,
            qualification_match_weight: 20,
            continuity_weight: 15,
            availability_immediacy_weight: 20,
            load_balance_weight: 15,
            preference_language_weight: 5,
          },
          fairness_rules: {
            no_sponsored_placement: true,
            new_provider_cold_start_boost: 5,
            fatigue_penalty_per_recent_offer: 3,
          },
        }),
      ],
    );

    // 5. Unified Provider Operational Profiles, Availability Windows & Slots
    await q.query(`
      CREATE TABLE care_matching.provider_operational_profiles (
        op_profile_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id uuid NOT NULL UNIQUE REFERENCES auth.users(user_id) ON DELETE CASCADE,
        provider_type varchar(24) NOT NULL CHECK (provider_type IN ('doctor','pharmacist')),
        accepting_requests boolean NOT NULL DEFAULT false,
        allowed_modalities jsonb NOT NULL DEFAULT '["text_consultation"]'::jsonb,
        allowed_country_codes jsonb NOT NULL DEFAULT '["IR"]'::jsonb,
        advisory_max_active_cases int NOT NULL DEFAULT 10 CHECK (advisory_max_active_cases > 0),
        timezone varchar(64) NOT NULL DEFAULT 'Asia/Tehran',
        last_assigned_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE TABLE care_matching.provider_availability_windows (
        window_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        weekday int NOT NULL CHECK (weekday >= 0 AND weekday <= 6),
        start_minute int NOT NULL CHECK (start_minute >= 0 AND start_minute < 1440),
        end_minute int NOT NULL CHECK (end_minute > start_minute AND end_minute <= 1440),
        modality varchar(32) NOT NULL DEFAULT 'any',
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE TABLE care_matching.provider_availability_slots (
        slot_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        modality varchar(32) NOT NULL DEFAULT 'text_consultation',
        starts_at timestamptz NOT NULL,
        ends_at timestamptz NOT NULL,
        status varchar(24) NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','HELD','BOOKED','BLOCKED','EXPIRED')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CHECK (ends_at > starts_at)
      )
    `);
    await q.query(`
      CREATE INDEX ix_provider_slots_lookup
      ON care_matching.provider_availability_slots (provider_user_id, status, starts_at)
    `);

    // 6. Distinct CareRequest Lifecycle Entity
    await q.query(`
      CREATE TABLE care_matching.care_requests (
        care_request_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        request_number varchar(40) NOT NULL UNIQUE,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        patient_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actual_patient_id uuid,
        requester_type varchar(20) NOT NULL DEFAULT 'self' CHECK (requester_type IN ('self','representative')),
        representative_relationship_id uuid,
        intake_session_id uuid REFERENCES intake.intake_sessions(session_id) ON DELETE SET NULL,
        matching_profile_id uuid REFERENCES intake.matching_feature_profiles(profile_id) ON DELETE SET NULL,
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL,
        topic_id uuid REFERENCES service_case.service_topics(topic_id) ON DELETE SET NULL,
        service_type_id uuid REFERENCES service_case.service_types(service_type_id) ON DELETE SET NULL,
        request_mode varchar(32) NOT NULL CHECK (request_mode IN (
          'SMART_INSTANT','SMART_SHORTLIST','SPECIFIC_PROVIDER','GUIDED_ROUTING','CONTINUITY_OF_CARE'
        )),
        requested_provider_type varchar(24) NOT NULL DEFAULT 'any_eligible' CHECK (requested_provider_type IN ('doctor','pharmacist','any_eligible')),
        target_provider_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        service_modality varchar(32) NOT NULL DEFAULT 'text_consultation' CHECK (service_modality IN (
          'text_consultation','phone_consultation','video_consultation','in_person','unsure'
        )),
        physical_country_code varchar(8) NOT NULL,
        preferred_language varchar(12) NOT NULL DEFAULT 'fa',
        urgency_declared varchar(24) NOT NULL DEFAULT 'routine' CHECK (urgency_declared IN ('routine','urgent','unsure')),
        patient_preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
        latest_safety_assessment_id uuid REFERENCES safety.safety_assessments(assessment_id) ON DELETE SET NULL,
        safety_routing_path varchar(32) CHECK (safety_routing_path IS NULL OR safety_routing_path IN ('EMERGENCY','URGENT_CLINICAL_REVIEW','ROUTINE')),
        status varchar(40) NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
          'DRAFT','SAFETY_EVALUATING','EMERGENCY_STOPPED','URGENT_REVIEW_PENDING',
          'CLOSED_REFERRED','READY_FOR_MATCHING','MATCHING_IN_PROGRESS',
          'AWAITING_PROVIDER_RESPONSE','AWAITING_PATIENT_SHORTLIST_CHOICE',
          'AWAITING_PATIENT_CONFIRMATION','NO_ELIGIBLE_PROVIDER',
          'ASSIGNED','IN_CARE_SESSION','CANCELLED'
        )),
        guided_routing_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
        idempotency_key varchar(128),
        version int NOT NULL DEFAULT 1 CHECK (version > 0),
        cancelled_reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_care_requests_owner_idempotency
      ON care_matching.care_requests (owner_user_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL
    `);
    await q.query(`
      CREATE INDEX ix_care_requests_owner_status
      ON care_matching.care_requests (owner_user_id, status, created_at DESC)
    `);

    // Wire cross-schema care_request_id FKs cleanly now that care_requests exists
    await q.query(`
      ALTER TABLE safety.safety_assessments
      ADD CONSTRAINT fk_safety_assessments_care_request
      FOREIGN KEY (care_request_id) REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE
    `);
    await q.query(`
      ALTER TABLE safety.safety_escalations
      ADD CONSTRAINT fk_safety_escalations_care_request
      FOREIGN KEY (care_request_id) REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE
    `);
    await q.query(`
      ALTER TABLE safety.safety_incidents
      ADD CONSTRAINT fk_safety_incidents_care_request
      FOREIGN KEY (care_request_id) REFERENCES care_matching.care_requests(care_request_id) ON DELETE SET NULL
    `);

    // 7. Matching Runs, Candidates (4-stage explainability), Sequential Offers & SlotReservations
    await q.query(`
      CREATE TABLE care_matching.matching_runs (
        run_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        care_request_id uuid NOT NULL REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE,
        safety_assessment_id uuid NOT NULL REFERENCES safety.safety_assessments(assessment_id) ON DELETE RESTRICT,
        policy_id uuid REFERENCES care_matching.matching_policies(policy_id) ON DELETE SET NULL,
        policy_version int NOT NULL DEFAULT 1,
        request_mode varchar(32) NOT NULL,
        allocation_mode varchar(24) NOT NULL DEFAULT 'SEQUENTIAL' CHECK (allocation_mode = 'SEQUENTIAL'),
        ai_execution_mode varchar(32) NOT NULL DEFAULT 'DISABLED_DETERMINISTIC_ONLY' CHECK (ai_execution_mode = 'DISABLED_DETERMINISTIC_ONLY'),
        blind_feature_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
        total_evaluated int NOT NULL DEFAULT 0,
        eligible_count int NOT NULL DEFAULT 0,
        outcome varchar(40) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE TABLE care_matching.care_match_candidates (
        candidate_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        run_id uuid NOT NULL REFERENCES care_matching.matching_runs(run_id) ON DELETE CASCADE,
        care_request_id uuid NOT NULL REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        provider_type varchar(24) NOT NULL CHECK (provider_type IN ('doctor','pharmacist')),
        stage_reached varchar(32) NOT NULL CHECK (stage_reached IN ('STAGE1_ELIGIBILITY','STAGE2_RELEVANCE','STAGE3_RANKING','STAGE4_PREFERENCE')),
        eligible boolean NOT NULL,
        disqualification_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
        clinical_relevance_score numeric(10,2) NOT NULL DEFAULT 0,
        operational_score numeric(10,2) NOT NULL DEFAULT 0,
        preference_score numeric(10,2) NOT NULL DEFAULT 0,
        total_score numeric(10,2) NOT NULL DEFAULT 0,
        rank_position int,
        explainability jsonb NOT NULL DEFAULT '{}'::jsonb,
        selected_for_shortlist boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_care_match_candidates_run
      ON care_matching.care_match_candidates (run_id, eligible, rank_position)
    `);

    await q.query(`
      CREATE TABLE care_matching.care_match_offers (
        offer_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        run_id uuid NOT NULL REFERENCES care_matching.matching_runs(run_id) ON DELETE CASCADE,
        care_request_id uuid NOT NULL REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        provider_type varchar(24) NOT NULL CHECK (provider_type IN ('doctor','pharmacist')),
        allocation_mode varchar(24) NOT NULL CHECK (allocation_mode IN ('SEQUENTIAL','SHORTLIST_PICK','SPECIFIC_PROVIDER')),
        sequence_no int NOT NULL DEFAULT 1 CHECK (sequence_no > 0),
        slot_id uuid REFERENCES care_matching.provider_availability_slots(slot_id) ON DELETE SET NULL,
        blind_card_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        status varchar(32) NOT NULL DEFAULT 'OFFERED' CHECK (status IN (
          'OFFERED','PROVIDER_ACCEPTED','PATIENT_CONFIRMED','PATIENT_DECLINED',
          'CONFIRM_EXPIRED','PROVIDER_DECLINED','EXPIRED','REVOKED_BY_SAFETY',
          'CANCELLED_BY_PATIENT','SUPERSEDED'
        )),
        decline_reason text,
        offered_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        provider_responded_at timestamptz,
        patient_confirm_expires_at timestamptz,
        patient_responded_at timestamptz,
        version int NOT NULL DEFAULT 1 CHECK (version > 0)
      )
    `);
    // Sequential Allocation Guarantee: STRICTLY AT MOST ONE active offer per care_request at any moment
    await q.query(`
      CREATE UNIQUE INDEX uq_care_match_offers_active_request
      ON care_matching.care_match_offers (care_request_id)
      WHERE status IN ('OFFERED','PROVIDER_ACCEPTED')
    `);
    await q.query(`
      CREATE INDEX ix_care_match_offers_provider
      ON care_matching.care_match_offers (provider_user_id, status, expires_at)
    `);

    await q.query(`
      CREATE TABLE care_matching.slot_reservations (
        reservation_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        slot_id uuid NOT NULL REFERENCES care_matching.provider_availability_slots(slot_id) ON DELETE CASCADE,
        care_request_id uuid NOT NULL REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE,
        offer_id uuid REFERENCES care_matching.care_match_offers(offer_id) ON DELETE SET NULL,
        reserved_for_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        status varchar(24) NOT NULL DEFAULT 'HELD' CHECK (status IN ('HELD','CONFIRMED','RELEASED','EXPIRED')),
        expires_at timestamptz NOT NULL,
        confirmed_at timestamptz,
        released_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    // Double-booking prevention: strictly at most one active HELD/CONFIRMED reservation per slot
    await q.query(`
      CREATE UNIQUE INDEX uq_slot_reservations_active_slot
      ON care_matching.slot_reservations (slot_id)
      WHERE status IN ('HELD','CONFIRMED')
    `);

    // 8. Distinct CareAssignment Entity (Links CareRequest + Offer + SafetyAssessment -> CareSession/ServiceCase)
    await q.query(`
      CREATE TABLE care_matching.care_assignments (
        assignment_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        care_request_id uuid NOT NULL REFERENCES care_matching.care_requests(care_request_id) ON DELETE RESTRICT,
        offer_id uuid NOT NULL REFERENCES care_matching.care_match_offers(offer_id) ON DELETE RESTRICT,
        safety_assessment_id uuid NOT NULL REFERENCES safety.safety_assessments(assessment_id) ON DELETE RESTRICT,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        provider_type varchar(24) NOT NULL CHECK (provider_type IN ('doctor','pharmacist')),
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL,
        slot_reservation_id uuid REFERENCES care_matching.slot_reservations(reservation_id) ON DELETE SET NULL,
        status varchar(32) NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN (
          'ASSIGNED','SESSION_STARTED','CANCELLED_PRE_SESSION','REVOKED_BY_SAFETY'
        )),
        assigned_at timestamptz NOT NULL DEFAULT now(),
        session_started_at timestamptz,
        cancelled_at timestamptz,
        cancellation_reason text
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_care_assignments_active_request
      ON care_matching.care_assignments (care_request_id)
      WHERE status IN ('ASSIGNED','SESSION_STARTED')
    `);

    // 9. Non-PHI Domain Outbox for pre-case & cross-entity Safety / CareRequest / Matching events
    await q.query(`
      CREATE TABLE care_matching.domain_outbox_events (
        outbox_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        event_type varchar(100) NOT NULL,
        aggregate_type varchar(40) NOT NULL,
        aggregate_id uuid NOT NULL,
        care_request_id uuid REFERENCES care_matching.care_requests(care_request_id) ON DELETE CASCADE,
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL,
        recipient_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        dedupe_key varchar(160) NOT NULL UNIQUE,
        correlation_id varchar(64),
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        status varchar(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','failed','dead')),
        attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        available_at timestamptz NOT NULL DEFAULT now(),
        sent_at timestamptz,
        last_error_code varchar(200),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_domain_outbox_pending
      ON care_matching.domain_outbox_events (status, available_at)
    `);

    await q.query(`
      CREATE TABLE care_matching.domain_outbox_attempts (
        attempt_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        outbox_id uuid NOT NULL REFERENCES care_matching.domain_outbox_events(outbox_id) ON DELETE CASCADE,
        status varchar(20) NOT NULL CHECK (status IN ('sent','failed','skipped','dead')),
        error_code varchar(200),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    // 10. ENABLE + FORCE ROW LEVEL SECURITY across ALL care_matching tables
    const matchingTables = [
      'matching_policies',
      'provider_operational_profiles',
      'provider_availability_windows',
      'provider_availability_slots',
      'care_requests',
      'matching_runs',
      'care_match_candidates',
      'care_match_offers',
      'slot_reservations',
      'care_assignments',
      'domain_outbox_events',
      'domain_outbox_attempts',
    ];
    for (const t of matchingTables) {
      await q.query(`ALTER TABLE care_matching.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE care_matching.${t} FORCE ROW LEVEL SECURITY`);
    }

    const actorExpr = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
    const activeUser = `EXISTS (SELECT 1 FROM auth.users u WHERE u.user_id = ${actorExpr} AND u.status = 'active')`;
    const serviceRead = `NULLIF(current_setting('app.rls_service', true), '') IN ('matching-engine', 'safety-engine', 'pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine')`;

    // Matching Policies
    await q.query(`
      CREATE POLICY matching_policies_read_v1 ON care_matching.matching_policies
      FOR SELECT USING (
        (active = true AND ${activeUser})
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.policy.manage')
        OR care_matching.matching_has_permission('matching.operations.read')
      )
    `);
    await q.query(`
      CREATE POLICY matching_policies_write_v1 ON care_matching.matching_policies
      FOR ALL USING (care_matching.matching_has_permission('matching.policy.manage'))
      WITH CHECK (care_matching.matching_has_permission('matching.policy.manage'))
    `);

    // Provider Operational Profiles & Availability Windows/Slots
    await q.query(`
      CREATE POLICY provider_op_profiles_read_v1 ON care_matching.provider_operational_profiles
      FOR SELECT USING (
        user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);
    await q.query(`
      CREATE POLICY provider_op_profiles_write_v1 ON care_matching.provider_operational_profiles
      FOR ALL USING (
        (user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work'))
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      ) WITH CHECK (
        (user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work'))
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);

    for (const availTbl of [
      'provider_availability_windows',
      'provider_availability_slots',
    ]) {
      await q.query(`
        CREATE POLICY ${availTbl}_read_v1 ON care_matching.${availTbl}
        FOR SELECT USING (
          provider_user_id = ${actorExpr}
          OR ${serviceRead}
          OR care_matching.matching_has_permission('matching.operations.read')
          OR care_matching.matching_has_permission('matching.operations.manage')
        )
      `);
      await q.query(`
        CREATE POLICY ${availTbl}_write_v1 ON care_matching.${availTbl}
        FOR ALL USING (
          (provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work'))
          OR ${serviceRead}
          OR care_matching.matching_has_permission('matching.operations.manage')
        ) WITH CHECK (
          (provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work'))
          OR ${serviceRead}
          OR care_matching.matching_has_permission('matching.operations.manage')
        )
      `);
    }

    // Helper function breaking care_requests <-> care_assignments RLS cycle
    await q.query(`
      CREATE OR REPLACE FUNCTION care_matching.provider_assigned_to_request(
        p_request_id uuid,
        p_actor_id uuid
      )
      RETURNS boolean
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = care_matching, pg_temp
      AS $$
        SELECT EXISTS (
          SELECT 1
          FROM care_matching.care_assignments ca
          WHERE ca.care_request_id = p_request_id
            AND ca.provider_user_id = p_actor_id
            AND ca.status IN ('ASSIGNED', 'SESSION_STARTED')
        );
      $$
    `);

    // CareRequests RLS (owner/patient vs service vs ops vs assigned provider)
    await q.query(`
      CREATE POLICY care_requests_read_v1 ON care_matching.care_requests
      FOR SELECT USING (
        owner_user_id = ${actorExpr}
        OR patient_user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR care_matching.matching_has_permission('matching.operations.manage')
        OR care_matching.provider_assigned_to_request(care_requests.care_request_id, ${actorExpr})
      )
    `);
    await q.query(`
      CREATE POLICY care_requests_write_v1 ON care_matching.care_requests
      FOR ALL USING (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      ) WITH CHECK (
        owner_user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);

    // MatchingRuns & CareMatchCandidates RLS (patients only see shortlist-selected candidates on their own requests!)
    await q.query(`
      CREATE POLICY matching_runs_read_v1 ON care_matching.matching_runs
      FOR SELECT USING (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR care_matching.matching_has_permission('matching.operations.manage')
        OR EXISTS (
          SELECT 1 FROM care_matching.care_requests cr
          WHERE cr.care_request_id = matching_runs.care_request_id
            AND (cr.owner_user_id = ${actorExpr} OR cr.patient_user_id = ${actorExpr})
        )
      )
    `);
    await q.query(`
      CREATE POLICY matching_runs_write_v1 ON care_matching.matching_runs
      FOR ALL USING (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      ) WITH CHECK (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);

    await q.query(`
      CREATE POLICY care_match_candidates_read_v1 ON care_matching.care_match_candidates
      FOR SELECT USING (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR care_matching.matching_has_permission('matching.operations.manage')
        OR (
          selected_for_shortlist = true
          AND EXISTS (
            SELECT 1 FROM care_matching.care_requests cr
            WHERE cr.care_request_id = care_match_candidates.care_request_id
              AND (cr.owner_user_id = ${actorExpr} OR cr.patient_user_id = ${actorExpr})
          )
        )
      )
    `);
    await q.query(`
      CREATE POLICY care_match_candidates_write_v1 ON care_matching.care_match_candidates
      FOR ALL USING (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      ) WITH CHECK (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);

    // CareMatchOffers RLS (provider sees ONLY their own offers; patient sees offers for own CareRequests)
    await q.query(`
      CREATE POLICY care_match_offers_read_v1 ON care_matching.care_match_offers
      FOR SELECT USING (
        provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR care_matching.matching_has_permission('matching.operations.manage')
        OR EXISTS (
          SELECT 1 FROM care_matching.care_requests cr
          WHERE cr.care_request_id = care_match_offers.care_request_id
            AND (cr.owner_user_id = ${actorExpr} OR cr.patient_user_id = ${actorExpr})
        )
      )
    `);
    await q.query(`
      CREATE POLICY care_match_offers_write_v1 ON care_matching.care_match_offers
      FOR ALL USING (
        (provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work'))
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
        OR EXISTS (
          SELECT 1 FROM care_matching.care_requests cr
          WHERE cr.care_request_id = care_match_offers.care_request_id
            AND cr.owner_user_id = ${actorExpr}
        )
      ) WITH CHECK (
        (provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work'))
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
        OR EXISTS (
          SELECT 1 FROM care_matching.care_requests cr
          WHERE cr.care_request_id = care_match_offers.care_request_id
            AND cr.owner_user_id = ${actorExpr}
        )
      )
    `);

    // SlotReservations & CareAssignments RLS
    await q.query(`
      CREATE POLICY slot_reservations_read_v1 ON care_matching.slot_reservations
      FOR SELECT USING (
        reserved_for_user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR EXISTS (
          SELECT 1 FROM care_matching.provider_availability_slots s
          WHERE s.slot_id = slot_reservations.slot_id AND s.provider_user_id = ${actorExpr}
        )
      )
    `);
    await q.query(`
      CREATE POLICY slot_reservations_write_v1 ON care_matching.slot_reservations
      FOR ALL USING (
        ${serviceRead}
        OR reserved_for_user_id = ${actorExpr}
        OR care_matching.matching_has_permission('matching.operations.manage')
      ) WITH CHECK (
        ${serviceRead}
        OR reserved_for_user_id = ${actorExpr}
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);

    await q.query(`
      CREATE POLICY care_assignments_read_v1 ON care_matching.care_assignments
      FOR SELECT USING (
        provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR care_matching.matching_has_permission('matching.operations.manage')
        OR EXISTS (
          SELECT 1 FROM care_matching.care_requests cr
          WHERE cr.care_request_id = care_assignments.care_request_id
            AND (cr.owner_user_id = ${actorExpr} OR cr.patient_user_id = ${actorExpr})
        )
      )
    `);
    await q.query(`
      CREATE POLICY care_assignments_write_v1 ON care_matching.care_assignments
      FOR ALL USING (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      ) WITH CHECK (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);

    // Domain Outbox RLS
    await q.query(`
      CREATE POLICY domain_outbox_events_rls_v1 ON care_matching.domain_outbox_events
      FOR ALL USING (
        recipient_user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR care_matching.matching_has_permission('matching.operations.manage')
      ) WITH CHECK (
        recipient_user_id = ${actorExpr}
        OR ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);
    await q.query(`
      CREATE POLICY domain_outbox_attempts_rls_v1 ON care_matching.domain_outbox_attempts
      FOR ALL USING (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.read')
        OR care_matching.matching_has_permission('matching.operations.manage')
      ) WITH CHECK (
        ${serviceRead}
        OR care_matching.matching_has_permission('matching.operations.manage')
      )
    `);

    // 11. Least-Privilege Grants for `yara_runtime`
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT USAGE ON SCHEMA care_matching TO yara_runtime;
          GRANT SELECT, INSERT, UPDATE, DELETE ON
            care_matching.matching_policies,
            care_matching.provider_operational_profiles,
            care_matching.provider_availability_windows,
            care_matching.provider_availability_slots,
            care_matching.care_requests,
            care_matching.matching_runs,
            care_matching.care_match_candidates,
            care_matching.care_match_offers,
            care_matching.slot_reservations,
            care_matching.care_assignments,
            care_matching.domain_outbox_events,
            care_matching.domain_outbox_attempts
            TO yara_runtime;
          GRANT EXECUTE ON FUNCTION
            care_matching.matching_has_permission(text),
            care_matching.provider_assigned_to_request(uuid, uuid),
            care_matching.request_lock_key(uuid),
            care_matching.slot_lock_key(uuid)
            TO yara_runtime;
        END IF;
      END
      $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE safety.safety_incidents DROP CONSTRAINT IF EXISTS fk_safety_incidents_care_request`,
    );
    await q.query(
      `ALTER TABLE safety.safety_escalations DROP CONSTRAINT IF EXISTS fk_safety_escalations_care_request`,
    );
    await q.query(
      `ALTER TABLE safety.safety_assessments DROP CONSTRAINT IF EXISTS fk_safety_assessments_care_request`,
    );
    await q.query(`DROP SCHEMA IF EXISTS care_matching CASCADE`);
    await q.query(
      `ALTER TABLE intake.supported_countries DROP COLUMN IF EXISTS phase3_jurisdiction_active`,
    );
    const codes = [
      'matching.policy.manage',
      'matching.operations.read',
      'matching.operations.manage',
      'provider.matching.work',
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
