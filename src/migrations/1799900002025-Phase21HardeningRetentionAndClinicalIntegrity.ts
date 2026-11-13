import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 2.1 Final Hardening — Clinical Integrity (INVALIDATED answer status &
 * non-destructive revision provenance), Canonical Retention Governance & Legal
 * Holds (no parallel storage/audit), Manageable Country Catalog, and
 * Attachment->Intake Session/Question linking metadata.
 */
export class Phase21HardeningRetentionAndClinicalIntegrity1799900002025 implements MigrationInterface {
  name = 'Phase21HardeningRetentionAndClinicalIntegrity1799900002025';

  async up(q: QueryRunner): Promise<void> {
    // 1. Permission for Retention Governance (admin / super_admin only)
    await q.query(
      `INSERT INTO auth.permissions (code, description) VALUES ('intake.retention.manage', 'intake.retention.manage') ON CONFLICT (code) DO NOTHING`,
    );
    await q.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT r, permission_id
      FROM auth.permissions
      CROSS JOIN unnest(ARRAY['admin','super_admin']::text[]) r
      WHERE code = 'intake.retention.manage'
      ON CONFLICT DO NOTHING
    `);

    // 2. Clinical Integrity: INVALIDATED answer status + non-destructive invalidation metadata
    for (const tbl of ['intake_answers', 'intake_answer_revisions']) {
      await q.query(`
        DO $$
        DECLARE r record;
        BEGIN
          FOR r IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'intake'
              AND t.relname = '${tbl}'
              AND c.contype = 'c'
              AND pg_get_constraintdef(c.oid) ~ 'answer_status|value_encrypted'
          LOOP
            EXECUTE format('ALTER TABLE intake.${tbl} DROP CONSTRAINT %I', r.conname);
          END LOOP;
        END $$;
      `);
    }

    await q.query(`
      ALTER TABLE intake.intake_answers
        ADD COLUMN IF NOT EXISTS invalidated_at timestamptz,
        ADD COLUMN IF NOT EXISTS invalidation_reason text,
        ADD COLUMN IF NOT EXISTS invalidated_by_question_key varchar(120),
        ADD COLUMN IF NOT EXISTS redacted_at timestamptz,
        ADD CONSTRAINT chk_intake_answers_status_v2 CHECK (
          answer_status IN ('ANSWERED','NONE_OF_THE_ABOVE','UNKNOWN','NOT_ANSWERED','DECLINED','INVALIDATED')
        ),
        ADD CONSTRAINT chk_intake_answers_value_v2 CHECK (
          answer_status <> 'ANSWERED' OR value_encrypted IS NOT NULL OR redacted_at IS NOT NULL
        )
    `);

    await q.query(`
      ALTER TABLE intake.intake_answer_revisions
        ADD CONSTRAINT chk_intake_answer_revisions_status_v2 CHECK (
          answer_status IN ('ANSWERED','NONE_OF_THE_ABOVE','UNKNOWN','NOT_ANSWERED','DECLINED','INVALIDATED')
        ),
        ADD CONSTRAINT chk_intake_answer_revisions_value_v2 CHECK (
          answer_status <> 'ANSWERED' OR value_encrypted IS NOT NULL
        )
    `);

    // 3. Canonical Retention Lifecycle Columns on Existing Tables (Zero Parallel Storage)
    await q.query(`
      ALTER TABLE intake.intake_sessions
        ADD COLUMN IF NOT EXISTS archived_at timestamptz,
        ADD COLUMN IF NOT EXISTS archive_reason text,
        ADD COLUMN IF NOT EXISTS redacted_at timestamptz,
        ADD COLUMN IF NOT EXISTS retention_policy_key varchar(64) NOT NULL DEFAULT 'standard_clinical'
    `);
    await q.query(`
      ALTER TABLE intake.matching_feature_profiles
        ADD COLUMN IF NOT EXISTS archived_at timestamptz,
        ADD COLUMN IF NOT EXISTS archive_reason text,
        ADD COLUMN IF NOT EXISTS redacted_at timestamptz,
        ADD COLUMN IF NOT EXISTS retention_policy_key varchar(64) NOT NULL DEFAULT 'matching_ephemeral'
    `);
    await q.query(`
      ALTER TABLE data_sharing.data_access_requests
        ADD COLUMN IF NOT EXISTS archived_at timestamptz
    `);
    await q.query(`
      ALTER TABLE data_sharing.data_sharing_grants
        ADD COLUMN IF NOT EXISTS archived_at timestamptz
    `);

    // 4. Canonical ServiceCase Attachment Metadata Linking (Question / Intake Session / Document Type)
    await q.query(`
      ALTER TABLE service_case.attachments
        ADD COLUMN IF NOT EXISTS intake_session_id uuid REFERENCES intake.intake_sessions(session_id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS question_id uuid REFERENCES intake.clinical_questions(question_id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS document_type varchar(80),
        ADD COLUMN IF NOT EXISTS archived_at timestamptz
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_attachments_intake_session
      ON service_case.attachments (intake_session_id, question_id)
      WHERE intake_session_id IS NOT NULL
    `);

    // 5. Retention Policies & Legal Holds (Integrated with Canonical AuditService)
    await q.query(`
      CREATE TABLE IF NOT EXISTS intake.retention_policies (
        policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        policy_key varchar(64) NOT NULL UNIQUE,
        data_category varchar(64) NOT NULL CHECK (data_category IN (
          'IDENTITY_DATA','MATCHING_INTAKE','CLINICAL_ANSWERS','CLINICAL_DOCUMENTS',
          'CONSENT_RECORDS','DATA_ACCESS_REQUESTS','DATA_SHARING_GRANTS',
          'AUDIT_LOGS','MEDICATION_ADHERENCE_REFERENCES'
        )),
        title_fa varchar(200) NOT NULL,
        title_en varchar(200) NOT NULL,
        retention_days int NOT NULL CHECK (retention_days >= 1),
        archive_after_days int CHECK (archive_after_days IS NULL OR archive_after_days >= 1),
        deletion_mode varchar(32) NOT NULL CHECK (deletion_mode IN (
          'ARCHIVE_ONLY','SOFT_REDACT','ANONYMIZE','DELETE_ALLOWED'
        )),
        auto_execute_enabled boolean NOT NULL DEFAULT false,
        requires_legal_signoff boolean NOT NULL DEFAULT true,
        legal_basis_reference text,
        active boolean NOT NULL DEFAULT false,
        version int NOT NULL DEFAULT 1 CHECK (version > 0),
        created_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        approved_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        approved_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CHECK (data_category NOT IN ('AUDIT_LOGS','CONSENT_RECORDS','DATA_SHARING_GRANTS') OR deletion_mode = 'ARCHIVE_ONLY'),
        CHECK (approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by)
      )
    `);

    await q.query(`
      CREATE TABLE IF NOT EXISTS intake.retention_legal_holds (
        hold_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        data_category varchar(64) NOT NULL CHECK (data_category IN (
          'IDENTITY_DATA','MATCHING_INTAKE','CLINICAL_ANSWERS','CLINICAL_DOCUMENTS',
          'CONSENT_RECORDS','DATA_ACCESS_REQUESTS','DATA_SHARING_GRANTS',
          'AUDIT_LOGS','MEDICATION_ADHERENCE_REFERENCES'
        )),
        target_entity_type varchar(48) NOT NULL CHECK (target_entity_type IN (
          'INTAKE_SESSION','SERVICE_CASE','MATCHING_PROFILE','PATIENT','GLOBAL_CATEGORY'
        )),
        target_entity_id uuid,
        reason text NOT NULL CHECK (length(trim(reason)) >= 3),
        legal_reference text,
        status varchar(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RELEASED')),
        placed_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        placed_at timestamptz NOT NULL DEFAULT now(),
        released_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        released_at timestamptz,
        release_reason text,
        CHECK (target_entity_type = 'GLOBAL_CATEGORY' OR target_entity_id IS NOT NULL)
      )
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_retention_legal_holds_active
      ON intake.retention_legal_holds (status, data_category, target_entity_type, target_entity_id)
    `);

    // 6. PANEL-Manageable Supported Countries Catalog (Zero Hardcoded List in APP)
    await q.query(`
      CREATE TABLE IF NOT EXISTS intake.supported_countries (
        country_code varchar(8) PRIMARY KEY,
        name_fa varchar(120) NOT NULL,
        name_en varchar(120) NOT NULL,
        dial_code varchar(16),
        service_allowed boolean NOT NULL DEFAULT true,
        requires_additional_notice boolean NOT NULL DEFAULT false,
        notice_fa text,
        notice_en text,
        sort_order int NOT NULL DEFAULT 100,
        active boolean NOT NULL DEFAULT true,
        updated_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const seedCountries: Array<[string, string, string, string, number]> = [
      ['IR', 'ایران', 'Iran', '+98', 1],
      ['DE', 'آلمان', 'Germany', '+49', 2],
      ['TR', 'ترکیه', 'Turkey', '+90', 3],
      ['AE', 'امارات متحده عربی', 'United Arab Emirates', '+971', 4],
      ['GB', 'بریتانیا', 'United Kingdom', '+44', 5],
      ['CA', 'کانادا', 'Canada', '+1', 6],
      ['US', 'ایالات متحده', 'United States', '+1', 7],
      ['FR', 'فرانسه', 'France', '+33', 8],
      ['NL', 'هلند', 'Netherlands', '+31', 9],
      ['SE', 'سوئد', 'Sweden', '+46', 10],
      ['AT', 'اتریش', 'Austria', '+43', 11],
      ['CH', 'سوئیس', 'Switzerland', '+41', 12],
      ['AU', 'استرالیا', 'Australia', '+61', 13],
      ['ES', 'اسپانیا', 'Spain', '+34', 14],
      ['IT', 'ایتالیا', 'Italy', '+39', 15],
      ['BE', 'بلژیک', 'Belgium', '+32', 16],
      ['DK', 'دانمارک', 'Denmark', '+45', 17],
      ['NO', 'نروژ', 'Norway', '+47', 18],
      ['FI', 'فنلاند', 'Finland', '+358', 19],
      ['QA', 'قطر', 'Qatar', '+974', 20],
      ['OM', 'عمان', 'Oman', '+968', 21],
      ['KW', 'کویت', 'Kuwait', '+965', 22],
      ['BH', 'بحرین', 'Bahrain', '+973', 23],
      ['SA', 'عربستان سعودی', 'Saudi Arabia', '+966', 24],
      ['IQ', 'عراق', 'Iraq', '+964', 25],
      ['AF', 'افغانستان', 'Afghanistan', '+93', 26],
      ['TJ', 'تاجیکستان', 'Tajikistan', '+992', 27],
      ['AM', 'ارمنستان', 'Armenia', '+374', 28],
      ['GE', 'گرجستان', 'Georgia', '+995', 29],
      ['AZ', 'آذربایجان', 'Azerbaijan', '+994', 30],
      ['JP', 'ژاپن', 'Japan', '+81', 31],
      ['KR', 'کره جنوبی', 'South Korea', '+82', 32],
      ['CN', 'چین', 'China', '+86', 33],
      ['IN', 'هند', 'India', '+91', 34],
      ['PK', 'پاکستان', 'Pakistan', '+92', 35],
      ['MY', 'مالزی', 'Malaysia', '+60', 36],
      ['SG', 'سنگاپور', 'Singapore', '+65', 37],
      ['NZ', 'نیوزیلند', 'New Zealand', '+64', 38],
      ['BR', 'برزیل', 'Brazil', '+55', 39],
      ['PL', 'لهستان', 'Poland', '+48', 40],
    ];
    for (const [code, fa, en, dial, sort] of seedCountries) {
      await q.query(
        `INSERT INTO intake.supported_countries (country_code, name_fa, name_en, dial_code, sort_order)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (country_code) DO NOTHING`,
        [code, fa, en, dial, sort],
      );
    }

    // 7. RLS + Policies + yara_runtime grants
    const actorExpr = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
    const activeUser = `${actorExpr} IS NOT NULL`;
    const serviceRead = `NULLIF(current_setting('app.rls_service', true), '') IN ('pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine')`;

    for (const t of [
      'retention_policies',
      'retention_legal_holds',
      'supported_countries',
    ]) {
      await q.query(`ALTER TABLE intake.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE intake.${t} FORCE ROW LEVEL SECURITY`);
    }

    await q.query(`
      CREATE POLICY retention_policies_read_v1 ON intake.retention_policies
      FOR SELECT USING (
        ${serviceRead}
        OR intake.intake_has_permission('intake.retention.manage')
        OR intake.intake_has_permission('intake.audit.read')
      )
    `);
    await q.query(`
      CREATE POLICY retention_policies_write_v1 ON intake.retention_policies
      FOR ALL USING (
        intake.intake_has_permission('intake.retention.manage')
      ) WITH CHECK (
        intake.intake_has_permission('intake.retention.manage')
      )
    `);

    await q.query(`
      CREATE POLICY retention_legal_holds_read_v1 ON intake.retention_legal_holds
      FOR SELECT USING (
        ${serviceRead}
        OR intake.intake_has_permission('intake.retention.manage')
        OR intake.intake_has_permission('intake.audit.read')
      )
    `);
    await q.query(`
      CREATE POLICY retention_legal_holds_write_v1 ON intake.retention_legal_holds
      FOR ALL USING (
        intake.intake_has_permission('intake.retention.manage')
      ) WITH CHECK (
        intake.intake_has_permission('intake.retention.manage')
      )
    `);

    await q.query(`
      CREATE POLICY supported_countries_read_v1 ON intake.supported_countries
      FOR SELECT USING (
        ${activeUser}
        OR ${serviceRead}
        OR intake.intake_has_permission('intake.topic.manage')
        OR intake.intake_has_permission('intake.retention.manage')
      )
    `);
    await q.query(`
      CREATE POLICY supported_countries_write_v1 ON intake.supported_countries
      FOR ALL USING (
        intake.intake_has_permission('intake.topic.manage')
        OR intake.intake_has_permission('intake.retention.manage')
      ) WITH CHECK (
        intake.intake_has_permission('intake.topic.manage')
        OR intake.intake_has_permission('intake.retention.manage')
      )
    `);

    // Allow retention governance & lifecycle service to perform controlled archival / expiry / redaction updates
    await q.query(`
      CREATE POLICY intake_sessions_retention_read_v1 ON intake.intake_sessions
      FOR SELECT USING (intake.intake_has_permission('intake.retention.manage'))
    `);
    await q.query(`
      CREATE POLICY intake_sessions_retention_update_v1 ON intake.intake_sessions
      FOR UPDATE USING (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      ) WITH CHECK (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      )
    `);
    await q.query(`
      CREATE POLICY matching_profiles_retention_read_v1 ON intake.matching_feature_profiles
      FOR SELECT USING (intake.intake_has_permission('intake.retention.manage'))
    `);
    await q.query(`
      CREATE POLICY matching_profiles_retention_update_v1 ON intake.matching_feature_profiles
      FOR UPDATE USING (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      ) WITH CHECK (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      )
    `);
    await q.query(`
      CREATE POLICY intake_answers_retention_read_v1 ON intake.intake_answers
      FOR SELECT USING (intake.intake_has_permission('intake.retention.manage'))
    `);
    await q.query(`
      CREATE POLICY intake_answers_retention_update_v1 ON intake.intake_answers
      FOR UPDATE USING (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      ) WITH CHECK (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      )
    `);
    await q.query(`
      CREATE POLICY data_access_requests_retention_read_v1 ON data_sharing.data_access_requests
      FOR SELECT USING (intake.intake_has_permission('intake.retention.manage'))
    `);
    await q.query(`
      CREATE POLICY data_access_requests_retention_update_v1 ON data_sharing.data_access_requests
      FOR UPDATE USING (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      ) WITH CHECK (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      )
    `);
    await q.query(`
      CREATE POLICY data_sharing_grants_retention_read_v1 ON data_sharing.data_sharing_grants
      FOR SELECT USING (intake.intake_has_permission('intake.retention.manage'))
    `);
    await q.query(`
      CREATE POLICY data_sharing_grants_retention_update_v1 ON data_sharing.data_sharing_grants
      FOR UPDATE USING (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      ) WITH CHECK (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      )
    `);
    await q.query(`
      CREATE POLICY service_cases_retention_read_v1 ON service_case.service_cases
      FOR SELECT USING (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      )
    `);
    await q.query(`
      CREATE POLICY attachments_retention_v1 ON service_case.attachments
      FOR ALL USING (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      ) WITH CHECK (
        intake.intake_has_permission('intake.retention.manage')
        OR ${serviceRead}
      )
    `);

    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON
            intake.retention_policies,
            intake.retention_legal_holds,
            intake.supported_countries
            TO yara_runtime;
        END IF;
      END $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP POLICY IF EXISTS attachments_retention_v1 ON service_case.attachments`,
    );
    await q.query(
      `DROP POLICY IF EXISTS service_cases_retention_read_v1 ON service_case.service_cases`,
    );
    await q.query(
      `DROP POLICY IF EXISTS data_sharing_grants_retention_update_v1 ON data_sharing.data_sharing_grants`,
    );
    await q.query(
      `DROP POLICY IF EXISTS data_sharing_grants_retention_read_v1 ON data_sharing.data_sharing_grants`,
    );
    await q.query(
      `DROP POLICY IF EXISTS data_access_requests_retention_update_v1 ON data_sharing.data_access_requests`,
    );
    await q.query(
      `DROP POLICY IF EXISTS data_access_requests_retention_read_v1 ON data_sharing.data_access_requests`,
    );
    await q.query(
      `DROP POLICY IF EXISTS intake_answers_retention_update_v1 ON intake.intake_answers`,
    );
    await q.query(
      `DROP POLICY IF EXISTS intake_answers_retention_read_v1 ON intake.intake_answers`,
    );
    await q.query(
      `DROP POLICY IF EXISTS matching_profiles_retention_update_v1 ON intake.matching_feature_profiles`,
    );
    await q.query(
      `DROP POLICY IF EXISTS matching_profiles_retention_read_v1 ON intake.matching_feature_profiles`,
    );
    await q.query(
      `DROP POLICY IF EXISTS intake_sessions_retention_update_v1 ON intake.intake_sessions`,
    );
    await q.query(
      `DROP POLICY IF EXISTS intake_sessions_retention_read_v1 ON intake.intake_sessions`,
    );
    await q.query(`DROP TABLE IF EXISTS intake.supported_countries`);
    await q.query(`DROP TABLE IF EXISTS intake.retention_legal_holds`);
    await q.query(`DROP TABLE IF EXISTS intake.retention_policies`);
    await q.query(
      `DROP INDEX IF EXISTS service_case.ix_attachments_intake_session`,
    );
    await q.query(`
      ALTER TABLE service_case.attachments
        DROP COLUMN IF EXISTS archived_at,
        DROP COLUMN IF EXISTS document_type,
        DROP COLUMN IF EXISTS question_id,
        DROP COLUMN IF EXISTS intake_session_id
    `);
    await q.query(`
      ALTER TABLE data_sharing.data_sharing_grants
        DROP COLUMN IF EXISTS archived_at
    `);
    await q.query(`
      ALTER TABLE data_sharing.data_access_requests
        DROP COLUMN IF EXISTS archived_at
    `);
    await q.query(`
      ALTER TABLE intake.matching_feature_profiles
        DROP COLUMN IF EXISTS retention_policy_key,
        DROP COLUMN IF EXISTS redacted_at,
        DROP COLUMN IF EXISTS archive_reason,
        DROP COLUMN IF EXISTS archived_at
    `);
    await q.query(`
      ALTER TABLE intake.intake_sessions
        DROP COLUMN IF EXISTS retention_policy_key,
        DROP COLUMN IF EXISTS redacted_at,
        DROP COLUMN IF EXISTS archive_reason,
        DROP COLUMN IF EXISTS archived_at
    `);
    await q.query(`
      ALTER TABLE intake.intake_answer_revisions
        DROP CONSTRAINT IF EXISTS chk_intake_answer_revisions_status_v2,
        DROP CONSTRAINT IF EXISTS chk_intake_answer_revisions_value_v2
    `);
    await q.query(`
      ALTER TABLE intake.intake_answer_revisions
        ADD CHECK (answer_status IN ('ANSWERED','NONE_OF_THE_ABOVE','UNKNOWN','NOT_ANSWERED','DECLINED')),
        ADD CHECK (answer_status <> 'ANSWERED' OR value_encrypted IS NOT NULL)
    `);
    await q.query(`
      ALTER TABLE intake.intake_answers
        DROP CONSTRAINT IF EXISTS chk_intake_answers_status_v2,
        DROP CONSTRAINT IF EXISTS chk_intake_answers_value_v2,
        DROP COLUMN IF EXISTS redacted_at,
        DROP COLUMN IF EXISTS invalidated_by_question_key,
        DROP COLUMN IF EXISTS invalidation_reason,
        DROP COLUMN IF EXISTS invalidated_at
    `);
    await q.query(`
      ALTER TABLE intake.intake_answers
        ADD CHECK (answer_status IN ('ANSWERED','NONE_OF_THE_ABOVE','UNKNOWN','NOT_ANSWERED','DECLINED')),
        ADD CHECK (answer_status <> 'ANSWERED' OR value_encrypted IS NOT NULL)
    `);
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code = 'intake.retention.manage')`,
    );
    await q.query(
      `DELETE FROM auth.permissions WHERE code = 'intake.retention.manage'`,
    );
  }
}
