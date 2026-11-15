import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 5 — Consultation Lifecycle & Communication.
 *
 * New `clinical` schema (3 tables, FORCE RLS) for versioned ClinicalRecord.
 * Extensions to `service_case` for conversation time-window, message delivery
 * states, attachment signed URLs, referral lifecycle, call sessions, follow-ups.
 * New `continuity` schema for CareJourney read model.
 *
 * ServiceCase IS the CareSession — no parallel session entity.
 * CaseConversation/CaseMessage/CaseAttachment are extended, not replaced.
 */
export class Phase5ConsultationLifecycle1799900002032
  implements MigrationInterface
{
  name = 'Phase5ConsultationLifecycle1799900002032';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. Create clinical schema ──────────────────────────────────────
    await q.query(`CREATE SCHEMA IF NOT EXISTS clinical`);

    // ── 2. clinical_records ────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS clinical.clinical_records (
        record_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        service_case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE CASCADE,
        care_request_id uuid REFERENCES care_matching.care_requests(care_request_id) ON DELETE SET NULL,
        care_assignment_id uuid REFERENCES care_matching.care_assignments(assignment_id) ON DELETE SET NULL,
        author_user_id uuid NOT NULL REFERENCES auth.users(user_id),
        author_role varchar(20) NOT NULL CHECK (author_role IN ('doctor', 'pharmacist')),
        version int NOT NULL DEFAULT 1,
        status varchar(20) NOT NULL DEFAULT 'DRAFT'
          CHECK (status IN ('DRAFT', 'FINALIZED', 'AMENDED', 'SUPERSEDED')),
        reason_for_visit text,
        confirmed_history text,
        patient_shared_info text,
        provider_findings text,
        provider_assessment text,
        recommendations text,
        care_plan text,
        prescription_reference_id uuid,
        need_follow_up boolean DEFAULT false,
        referral_specialty varchar(100),
        finalized_at timestamptz,
        finalized_by uuid REFERENCES auth.users(user_id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (service_case_id, version)
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_clinical_records_case ON clinical.clinical_records (service_case_id, version)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_clinical_records_author ON clinical.clinical_records (author_user_id)`,
    );

    // ── 3. clinical_findings ───────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS clinical.clinical_findings (
        finding_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        record_id uuid NOT NULL REFERENCES clinical.clinical_records(record_id) ON DELETE CASCADE,
        finding_type varchar(40) NOT NULL
          CHECK (finding_type IN ('SYMPTOM', 'SIGN', 'LAB_RESULT', 'IMAGING', 'OTHER')),
        description text NOT NULL,
        source varchar(40) NOT NULL DEFAULT 'PROVIDER_OBSERVED'
          CHECK (source IN ('PATIENT_REPORTED', 'PROVIDER_OBSERVED', 'PROVIDER_ASSESSMENT', 'SYSTEM_GENERATED', 'EXTERNAL')),
        recorded_by uuid NOT NULL REFERENCES auth.users(user_id),
        recorded_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_clinical_findings_record ON clinical.clinical_findings (record_id)`,
    );

    // ── 4. care_plans ──────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS clinical.care_plans (
        plan_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        record_id uuid NOT NULL REFERENCES clinical.clinical_records(record_id) ON DELETE CASCADE,
        item_type varchar(40) NOT NULL
          CHECK (item_type IN ('MEDICATION', 'LIFESTYLE', 'MONITORING', 'FOLLOW_UP', 'REFERRAL', 'OTHER')),
        description text NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'ACTIVE'
          CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
        created_by uuid NOT NULL REFERENCES auth.users(user_id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_care_plans_record ON clinical.care_plans (record_id)`,
    );

    // ── 5. Extend conversations (time-window) ──────────────────────────
    await q.query(
      `ALTER TABLE service_case.conversations ADD COLUMN IF NOT EXISTS closed_at timestamptz`,
    );
    await q.query(
      `ALTER TABLE service_case.conversations ADD COLUMN IF NOT EXISTS close_reason varchar(100)`,
    );

    // ── 6. Extend messages (delivery states) ───────────────────────────
    await q.query(
      `ALTER TABLE service_case.messages ADD COLUMN IF NOT EXISTS delivery_state varchar(20) NOT NULL DEFAULT 'ACCEPTED'
        CHECK (delivery_state IN ('ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'FAILED'))`,
    );
    await q.query(
      `ALTER TABLE service_case.messages ADD COLUMN IF NOT EXISTS sent_at timestamptz`,
    );
    await q.query(
      `ALTER TABLE service_case.messages ADD COLUMN IF NOT EXISTS delivered_at timestamptz`,
    );

    // ── 7. Extend attachments (signed URLs) ────────────────────────────
    await q.query(
      `ALTER TABLE service_case.attachments ADD COLUMN IF NOT EXISTS signed_url_expires_at timestamptz`,
    );

    // ── 8. Extend case_referrals (full lifecycle) ──────────────────────
    await q.query(
      `ALTER TABLE service_case.case_referrals ADD COLUMN IF NOT EXISTS consent_id uuid`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals ADD COLUMN IF NOT EXISTS target_provider_user_id uuid REFERENCES auth.users(user_id)`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals ADD COLUMN IF NOT EXISTS priority varchar(20) DEFAULT 'routine'
        CHECK (priority IN ('routine', 'urgent', 'emergency'))`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals ADD COLUMN IF NOT EXISTS summary text`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals ADD COLUMN IF NOT EXISTS required_documents text`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals ADD COLUMN IF NOT EXISTS status varchar(30) NOT NULL DEFAULT 'DRAFT'
        CHECK (status IN ('DRAFT', 'PENDING_CONSENT', 'READY_FOR_TRANSFER', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'COMPLETED', 'CANCELLED'))`,
    );

    // ── 9. call_sessions ───────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS service_case.call_sessions (
        call_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        service_case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE CASCADE,
        care_request_id uuid REFERENCES care_matching.care_requests(care_request_id) ON DELETE SET NULL,
        care_assignment_id uuid REFERENCES care_matching.care_assignments(assignment_id) ON DELETE SET NULL,
        initiator_user_id uuid NOT NULL REFERENCES auth.users(user_id),
        call_type varchar(10) NOT NULL CHECK (call_type IN ('AUDIO', 'VIDEO')),
        status varchar(20) NOT NULL DEFAULT 'CREATED'
          CHECK (status IN ('CREATED', 'PREPARING', 'READY', 'ACTIVE', 'INTERRUPTED', 'ENDED', 'CANCELLED', 'FAILED')),
        recording_enabled boolean NOT NULL DEFAULT false,
        provider_adapter_ref varchar(100),
        failure_reason text,
        started_at timestamptz,
        ended_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_call_sessions_case ON service_case.call_sessions (service_case_id)`,
    );

    // ── 10. follow_ups ─────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS service_case.follow_ups (
        follow_up_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        service_case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE CASCADE,
        care_request_id uuid REFERENCES care_matching.care_requests(care_request_id) ON DELETE SET NULL,
        clinical_record_id uuid REFERENCES clinical.clinical_records(record_id) ON DELETE SET NULL,
        created_by uuid NOT NULL REFERENCES auth.users(user_id),
        follow_up_type varchar(40) NOT NULL
          CHECK (follow_up_type IN ('RECOMMENDATION', 'REMINDER', 'STATUS_CHECK', 'NEW_CONSULTATION_REQUEST', 'NEW_BOOKING')),
        scheduled_for timestamptz,
        status varchar(20) NOT NULL DEFAULT 'SCHEDULED'
          CHECK (status IN ('SCHEDULED', 'PENDING', 'COMPLETED', 'CANCELLED')),
        notes text,
        completed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_follow_ups_case ON service_case.follow_ups (service_case_id)`,
    );

    // ── 11. Create continuity schema + care_journeys ───────────────────
    await q.query(`CREATE SCHEMA IF NOT EXISTS continuity`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS continuity.care_journeys (
        journey_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        patient_user_id uuid NOT NULL REFERENCES auth.users(user_id),
        care_request_id uuid REFERENCES care_matching.care_requests(care_request_id) ON DELETE SET NULL,
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL,
        journey_type varchar(40) NOT NULL DEFAULT 'CONSULTATION',
        summary jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_care_journeys_patient ON continuity.care_journeys (patient_user_id, created_at DESC)`,
    );

    // ── 12. RLS for clinical schema ────────────────────────────────────
    const clinicalTables = [
      'clinical_records',
      'clinical_findings',
      'care_plans',
    ];
    for (const t of clinicalTables) {
      await q.query(`ALTER TABLE clinical.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE clinical.${t} FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY ${t}_read_v1 ON clinical.${t}
        FOR SELECT USING (NULLIF(current_setting('app.rls_service', true), '') = 'clinical-ops')
      `);
      await q.query(`
        CREATE POLICY ${t}_write_v1 ON clinical.${t}
        FOR ALL USING (NULLIF(current_setting('app.rls_service', true), '') = 'clinical-ops') WITH CHECK (NULLIF(current_setting('app.rls_service', true), '') = 'clinical-ops')
      `);
    }

    // ── 13. RLS for continuity schema ──────────────────────────────────
    await q.query(
      `ALTER TABLE continuity.care_journeys ENABLE ROW LEVEL SECURITY`,
    );
    await q.query(
      `ALTER TABLE continuity.care_journeys FORCE ROW LEVEL SECURITY`,
    );
    await q.query(`
      CREATE POLICY care_journeys_read_v1 ON continuity.care_journeys
      FOR SELECT USING (NULLIF(current_setting('app.rls_service', true), '') = 'continuity-ops')
    `);
    await q.query(`
      CREATE POLICY care_journeys_write_v1 ON continuity.care_journeys
      FOR ALL USING (NULLIF(current_setting('app.rls_service', true), '') = 'continuity-ops') WITH CHECK (NULLIF(current_setting('app.rls_service', true), '') = 'continuity-ops')
    `);

    // ── 14. RLS for new service_case tables ────────────────────────────
    const newServiceCaseTables = ['call_sessions', 'follow_ups'];
    for (const t of newServiceCaseTables) {
      await q.query(
        `ALTER TABLE service_case.${t} ENABLE ROW LEVEL SECURITY`,
      );
      await q.query(`ALTER TABLE service_case.${t} FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY ${t}_read_v1 ON service_case.${t}
        FOR SELECT USING (NULLIF(current_setting('app.rls_service', true), '') IN ('service-case-ops', 'consultation-lifecycle-ops'))
      `);
      await q.query(`
        CREATE POLICY ${t}_write_v1 ON service_case.${t}
        FOR ALL USING (NULLIF(current_setting('app.rls_service', true), '') IN ('service-case-ops', 'consultation-lifecycle-ops')) WITH CHECK (NULLIF(current_setting('app.rls_service', true), '') IN ('service-case-ops', 'consultation-lifecycle-ops'))
      `);
    }

    // Extend service_cases read policy for clinical-ops and continuity-ops
    await q.query(`
      DROP POLICY IF EXISTS service_cases_retention_read_v1 ON service_case.service_cases;
      CREATE POLICY service_cases_retention_read_v1 ON service_case.service_cases
      FOR SELECT USING (
        intake.intake_has_permission('intake.retention.manage'::text)
        OR (NULLIF(current_setting('app.rls_service'::text, true), ''::text) = ANY (
          ARRAY['pharmacist-ops'::text, 'consultation-lifecycle-ops'::text, 'intake-engine'::text, 'clinical-ops'::text, 'continuity-ops'::text]
        ))
      );
    `);

    // ── 15. Seed permissions ───────────────────────────────────────────
    await q.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES
        ('consultation.read', 'Read consultation data'),
        ('consultation.manage', 'Manage consultation lifecycle'),
        ('clinical.read', 'Read clinical records'),
        ('clinical.write', 'Write clinical records'),
        ('communication.read', 'Read conversations'),
        ('communication.write', 'Write messages'),
        ('continuity.read', 'Read continuity data'),
        ('continuity.manage', 'Manage referrals and follow-ups')
      ON CONFLICT (code) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // Drop new tables (reverse order)
    await q.query(`DROP TABLE IF EXISTS service_case.follow_ups CASCADE`);
    await q.query(`DROP TABLE IF EXISTS service_case.call_sessions CASCADE`);
    await q.query(`DROP TABLE IF EXISTS continuity.care_journeys CASCADE`);
    await q.query(`DROP SCHEMA IF EXISTS continuity CASCADE`);
    await q.query(`DROP TABLE IF EXISTS clinical.care_plans CASCADE`);
    await q.query(`DROP TABLE IF EXISTS clinical.clinical_findings CASCADE`);
    await q.query(`DROP TABLE IF EXISTS clinical.clinical_records CASCADE`);
    await q.query(`DROP SCHEMA IF EXISTS clinical CASCADE`);

    // Remove added columns
    await q.query(
      `ALTER TABLE service_case.conversations DROP COLUMN IF EXISTS closed_at`,
    );
    await q.query(
      `ALTER TABLE service_case.conversations DROP COLUMN IF EXISTS close_reason`,
    );
    await q.query(
      `ALTER TABLE service_case.messages DROP COLUMN IF EXISTS delivery_state`,
    );
    await q.query(
      `ALTER TABLE service_case.messages DROP COLUMN IF EXISTS sent_at`,
    );
    await q.query(
      `ALTER TABLE service_case.messages DROP COLUMN IF EXISTS delivered_at`,
    );
    await q.query(
      `ALTER TABLE service_case.attachments DROP COLUMN IF EXISTS signed_url_expires_at`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals DROP COLUMN IF EXISTS consent_id`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals DROP COLUMN IF EXISTS target_provider_user_id`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals DROP COLUMN IF EXISTS priority`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals DROP COLUMN IF EXISTS summary`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals DROP COLUMN IF EXISTS required_documents`,
    );
    await q.query(
      `ALTER TABLE service_case.case_referrals DROP COLUMN IF EXISTS status`,
    );

    // Remove seeded permissions
    await q.query(`
      DELETE FROM auth.permissions WHERE code IN (
        'consultation.read', 'consultation.manage',
        'clinical.read', 'clinical.write',
        'communication.read', 'communication.write',
        'continuity.read', 'continuity.manage'
      )
    `);
  }
}
