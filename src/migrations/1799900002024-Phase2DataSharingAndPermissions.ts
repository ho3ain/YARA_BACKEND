import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 2 — Consultation-Bound Patient Data Sharing Permissions, Access Grants,
 * Immutable Data Access Audit Logs, Canonical Medication/Adherence/Health
 * Read-Only RLS Extensions, and Phase 2 Governance Permissions Seed.
 */
export class Phase2DataSharingAndPermissions1799900002024 implements MigrationInterface {
  name = 'Phase2DataSharingAndPermissions1799900002024';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE SCHEMA IF NOT EXISTS data_sharing`);

    // 1. Seed Phase 2 canonical RBAC permissions
    const permissionRoles: Array<[string, string[]]> = [
      ['intake.question.manage', ['admin', 'super_admin']],
      ['intake.questionnaire.manage', ['admin', 'super_admin']],
      ['intake.topic.manage', ['admin', 'super_admin']],
      ['intake.rule.manage', ['admin', 'super_admin']],
      [
        'intake.clinical.review',
        ['doctor', 'pharmacist', 'admin', 'super_admin'],
      ],
      ['intake.clinical.approve', ['doctor', 'pharmacist', 'super_admin']],
      ['intake.governance.publish', ['admin', 'super_admin']],
      ['intake.audit.read', ['admin', 'super_admin']],
      ['data_sharing.governance.read', ['admin', 'super_admin']],
    ];
    for (const [code, roles] of permissionRoles) {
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

    // 2. Data Access Requests (10-component consultation-bound request)
    await q.query(`
      CREATE TABLE data_sharing.data_access_requests (
        request_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        requester_provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        patient_owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        patient_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actual_patient_id uuid REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT,
        requested_data_types text[] NOT NULL CHECK (
          cardinality(requested_data_types) > 0
          AND requested_data_types <@ ARRAY[
            'MEDICATIONS','MEDICATION_ADHERENCE','PRESCRIPTIONS',
            'LAB_RESULTS','HEALTH_OBSERVATIONS','CLINICAL_HISTORY','ATTACHMENTS'
          ]::text[]
        ),
        purpose_code varchar(64) NOT NULL CHECK (purpose_code IN (
          'CONSULTATION_ASSESSMENT','MEDICATION_SAFETY_REVIEW','ADHERENCE_FOLLOWUP','CLINICAL_CONTEXT'
        )),
        purpose_description text NOT NULL CHECK (length(trim(purpose_description)) >= 3),
        time_range_from timestamptz,
        time_range_to timestamptz,
        requested_duration_hours int NOT NULL CHECK (requested_duration_hours BETWEEN 1 AND 720),
        status varchar(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN (
          'PENDING','APPROVED','PARTIALLY_APPROVED','REJECTED','EXPIRED','CANCELLED'
        )),
        decision_note text,
        decided_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        decided_at timestamptz,
        expires_at timestamptz NOT NULL,
        idempotency_key varchar(128),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CHECK (time_range_from IS NULL OR time_range_to IS NULL OR time_range_to >= time_range_from)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_data_access_requests_idempotency
      ON data_sharing.data_access_requests (case_id, requester_provider_user_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL
    `);
    await q.query(`
      CREATE INDEX ix_data_access_requests_case_status
      ON data_sharing.data_access_requests (case_id, status, created_at DESC)
    `);

    // 3. Explicit Consultation-Bound Scoped Grants (READ_ONLY; zero prescription/write authority)
    await q.query(`
      CREATE TABLE data_sharing.data_sharing_grants (
        grant_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        request_id uuid NOT NULL REFERENCES data_sharing.data_access_requests(request_id) ON DELETE RESTRICT,
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        patient_owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        patient_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actual_patient_id uuid REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        allowed_data_types text[] NOT NULL CHECK (
          cardinality(allowed_data_types) > 0
          AND allowed_data_types <@ ARRAY[
            'MEDICATIONS','MEDICATION_ADHERENCE','PRESCRIPTIONS',
            'LAB_RESULTS','HEALTH_OBSERVATIONS','CLINICAL_HISTORY','ATTACHMENTS'
          ]::text[]
        ),
        purpose_code varchar(64) NOT NULL,
        access_mode varchar(16) NOT NULL DEFAULT 'READ_ONLY' CHECK (access_mode = 'READ_ONLY'),
        time_range_from timestamptz,
        time_range_to timestamptz,
        status varchar(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED','EXPIRED')),
        granted_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        granted_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        revoked_at timestamptz,
        revoked_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        revoke_reason text,
        consent_snapshot jsonb NOT NULL CHECK (jsonb_typeof(consent_snapshot) = 'object'),
        row_version int NOT NULL DEFAULT 1 CHECK (row_version > 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CHECK (granted_by <> provider_user_id),
        CHECK (expires_at > granted_at),
        CHECK (status <> 'REVOKED' OR revoked_at IS NOT NULL)
      )
    `);
    await q.query(`
      CREATE INDEX ix_data_sharing_grants_live
      ON data_sharing.data_sharing_grants (provider_user_id, case_id, status, expires_at)
    `);

    // 4. Immutable Data Access Logs
    await q.query(`
      CREATE TABLE data_sharing.data_access_logs (
        log_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        grant_id uuid REFERENCES data_sharing.data_sharing_grants(grant_id) ON DELETE RESTRICT,
        request_id uuid REFERENCES data_sharing.data_access_requests(request_id) ON DELETE RESTRICT,
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        actor_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actor_role varchar(40) NOT NULL,
        action varchar(48) NOT NULL CHECK (action IN (
          'REQUEST_CREATED','GRANT_APPROVED','GRANT_REJECTED','GRANT_REVOKED',
          'GRANT_EXPIRED','DATA_VIEWED','ACCESS_DENIED','ADHERENCE_SUMMARY_VIEWED'
        )),
        data_type varchar(40),
        record_count int NOT NULL DEFAULT 0 CHECK (record_count >= 0),
        decision varchar(16) NOT NULL CHECK (decision IN ('ALLOW','DENY')),
        reason_code varchar(80) NOT NULL,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`
      CREATE INDEX ix_data_access_logs_case_time
      ON data_sharing.data_access_logs (case_id, created_at DESC)
    `);
    await q.query(`
      CREATE TRIGGER trg_data_access_logs_immutable
      BEFORE UPDATE OR DELETE ON data_sharing.data_access_logs
      FOR EACH ROW EXECUTE FUNCTION intake.prevent_immutable_mutation()
    `);

    // 5. Canonical DB Grant Evaluator for Read-Only Clinical Sharing RLS
    await q.query(`
      CREATE OR REPLACE FUNCTION data_sharing.has_active_grant(
        provider uuid,
        target_patient_id uuid,
        target_user_id uuid,
        req_data_type text
      )
      RETURNS boolean
      LANGUAGE sql
      STABLE
      AS $$
        SELECT EXISTS (
          SELECT 1
          FROM data_sharing.data_sharing_grants g
          JOIN service_case.service_cases sc ON sc.case_id = g.case_id
          WHERE provider IS NOT NULL
            AND g.provider_user_id = provider
            AND g.status = 'ACTIVE'
            AND g.revoked_at IS NULL
            AND g.expires_at > clock_timestamp()
            AND sc.assigned_provider_user_id = provider
            AND sc.status NOT IN ('completed', 'cancelled', 'refunded')
            AND req_data_type = ANY(g.allowed_data_types)
            AND user_profiles.provider_is_eligible(provider, sc.service_type_id)
            AND (
              (target_patient_id IS NOT NULL AND g.actual_patient_id = target_patient_id)
              OR (target_user_id IS NOT NULL AND (g.patient_user_id = target_user_id OR g.patient_owner_user_id = target_user_id))
            )
        )
      $$
    `);

    // 6. RLS on data_sharing schema (FORCE)
    for (const t of [
      'data_access_requests',
      'data_sharing_grants',
      'data_access_logs',
    ]) {
      await q.query(`ALTER TABLE data_sharing.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE data_sharing.${t} FORCE ROW LEVEL SECURITY`);
    }

    const actorExpr = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
    const serviceRead = `NULLIF(current_setting('app.rls_service', true), '') IN ('pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine')`;
    const govRead = `intake.intake_has_permission('data_sharing.governance.read')`;

    await q.query(`
      CREATE POLICY data_access_requests_read_v1 ON data_sharing.data_access_requests
      FOR SELECT USING (
        patient_owner_user_id = ${actorExpr}
        OR patient_user_id = ${actorExpr}
        OR requester_provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${govRead}
      )
    `);
    await q.query(`
      CREATE POLICY data_access_requests_provider_insert_v1 ON data_sharing.data_access_requests
      FOR INSERT WITH CHECK (
        requester_provider_user_id = ${actorExpr}
        AND EXISTS (
          SELECT 1 FROM service_case.service_cases sc
          WHERE sc.case_id = data_access_requests.case_id
            AND sc.assigned_provider_user_id = ${actorExpr}
            AND sc.status NOT IN ('completed', 'cancelled', 'refunded')
        )
      )
    `);
    await q.query(`
      CREATE POLICY data_access_requests_decision_update_v1 ON data_sharing.data_access_requests
      FOR UPDATE USING (
        patient_owner_user_id = ${actorExpr}
        OR patient_user_id = ${actorExpr}
        OR (requester_provider_user_id = ${actorExpr} AND status = 'PENDING')
      ) WITH CHECK (
        patient_owner_user_id = ${actorExpr}
        OR patient_user_id = ${actorExpr}
        OR requester_provider_user_id = ${actorExpr}
      )
    `);

    await q.query(`
      CREATE POLICY data_sharing_grants_read_v1 ON data_sharing.data_sharing_grants
      FOR SELECT USING (
        patient_owner_user_id = ${actorExpr}
        OR patient_user_id = ${actorExpr}
        OR provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${govRead}
      )
    `);
    await q.query(`
      CREATE POLICY data_sharing_grants_patient_write_v1 ON data_sharing.data_sharing_grants
      FOR INSERT WITH CHECK (
        granted_by = ${actorExpr}
        AND (patient_owner_user_id = ${actorExpr} OR patient_user_id = ${actorExpr})
      )
    `);
    await q.query(`
      CREATE POLICY data_sharing_grants_patient_update_v1 ON data_sharing.data_sharing_grants
      FOR UPDATE USING (
        patient_owner_user_id = ${actorExpr}
        OR patient_user_id = ${actorExpr}
        OR (provider_user_id = ${actorExpr} AND status = 'ACTIVE' AND expires_at <= clock_timestamp())
      ) WITH CHECK (
        patient_owner_user_id = ${actorExpr}
        OR patient_user_id = ${actorExpr}
        OR (provider_user_id = ${actorExpr} AND status = 'EXPIRED')
      )
    `);

    await q.query(`
      CREATE POLICY data_access_logs_read_v1 ON data_sharing.data_access_logs
      FOR SELECT USING (
        actor_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${govRead}
        OR EXISTS (
          SELECT 1 FROM service_case.service_cases sc
          WHERE sc.case_id = data_access_logs.case_id
            AND (sc.owner_user_id = ${actorExpr} OR sc.patient_user_id = ${actorExpr})
        )
      )
    `);
    await q.query(`
      CREATE POLICY data_access_logs_insert_v1 ON data_sharing.data_access_logs
      FOR INSERT WITH CHECK (
        actor_user_id = ${actorExpr}
      )
    `);

    // 7. Read-Only (FOR SELECT) RLS policies on existing canonical patient medication/adherence/health tables
    await q.query(`
      CREATE POLICY patient_medication_data_sharing_read_v1 ON medication.patient_medications
      FOR SELECT USING (
        data_sharing.has_active_grant(${actorExpr}, patient_id, NULL, 'MEDICATIONS')
        OR data_sharing.has_active_grant(${actorExpr}, patient_id, NULL, 'MEDICATION_ADHERENCE')
      )
    `);
    await q.query(`
      CREATE POLICY medication_plans_data_sharing_read_v1 ON medication.medication_plans
      FOR SELECT USING (
        EXISTS (
          SELECT 1 FROM medication.patient_medications pm
          WHERE pm.patient_medication_id = medication_plans.patient_medication_id
            AND (
              data_sharing.has_active_grant(${actorExpr}, pm.patient_id, NULL, 'MEDICATIONS')
              OR data_sharing.has_active_grant(${actorExpr}, pm.patient_id, NULL, 'MEDICATION_ADHERENCE')
            )
        )
      )
    `);
    await q.query(`
      CREATE POLICY medication_intake_logs_data_sharing_read_v1 ON medication.medication_intake_logs
      FOR SELECT USING (
        EXISTS (
          SELECT 1 FROM medication.patient_medications pm
          WHERE pm.patient_medication_id = medication_intake_logs.patient_medication_id
            AND data_sharing.has_active_grant(${actorExpr}, pm.patient_id, NULL, 'MEDICATION_ADHERENCE')
        )
      )
    `);
    await q.query(`
      CREATE POLICY medication_adherence_data_sharing_read_v1 ON medication.medication_adherence
      FOR SELECT USING (
        EXISTS (
          SELECT 1 FROM medication.patient_medications pm
          WHERE pm.patient_medication_id = medication_adherence.patient_medication_id
            AND data_sharing.has_active_grant(${actorExpr}, pm.patient_id, NULL, 'MEDICATION_ADHERENCE')
        )
      )
    `);
    await q.query(`
      CREATE POLICY health_observations_data_sharing_read_v1 ON health.health_observations
      FOR SELECT USING (
        data_sharing.has_active_grant(${actorExpr}, NULL, user_id, 'HEALTH_OBSERVATIONS')
      )
    `);

    // 8. Grant runtime privileges if yara_runtime role exists
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT USAGE ON SCHEMA data_sharing TO yara_runtime;
          GRANT SELECT, INSERT, UPDATE, DELETE ON
            data_sharing.data_access_requests,
            data_sharing.data_sharing_grants
            TO yara_runtime;
          GRANT SELECT, INSERT ON data_sharing.data_access_logs TO yara_runtime;
          GRANT EXECUTE ON FUNCTION data_sharing.has_active_grant(uuid, uuid, uuid, text) TO yara_runtime;
        END IF;
      END
      $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP POLICY IF EXISTS health_observations_data_sharing_read_v1 ON health.health_observations`,
    );
    await q.query(
      `DROP POLICY IF EXISTS medication_adherence_data_sharing_read_v1 ON medication.medication_adherence`,
    );
    await q.query(
      `DROP POLICY IF EXISTS medication_intake_logs_data_sharing_read_v1 ON medication.medication_intake_logs`,
    );
    await q.query(
      `DROP POLICY IF EXISTS medication_plans_data_sharing_read_v1 ON medication.medication_plans`,
    );
    await q.query(
      `DROP POLICY IF EXISTS patient_medication_data_sharing_read_v1 ON medication.patient_medications`,
    );

    await q.query(`DROP TABLE IF EXISTS data_sharing.data_access_logs`);
    await q.query(`DROP TABLE IF EXISTS data_sharing.data_sharing_grants`);
    await q.query(`DROP TABLE IF EXISTS data_sharing.data_access_requests`);
    await q.query(
      `DROP FUNCTION IF EXISTS data_sharing.has_active_grant(uuid, uuid, uuid, text)`,
    );
    await q.query(`DROP SCHEMA IF EXISTS data_sharing`);

    const codes = [
      'intake.question.manage',
      'intake.questionnaire.manage',
      'intake.topic.manage',
      'intake.rule.manage',
      'intake.clinical.review',
      'intake.clinical.approve',
      'intake.governance.publish',
      'intake.audit.read',
      'data_sharing.governance.read',
    ];
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code = ANY($1::text[]))`,
      [codes],
    );
    await q.query(`DELETE FROM auth.permissions WHERE code = ANY($1::text[])`, [
      codes,
    ]);
  }
}
