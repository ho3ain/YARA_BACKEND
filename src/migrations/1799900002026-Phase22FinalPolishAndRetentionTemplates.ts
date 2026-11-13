import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 2.2 Final Polish:
 *  1. Expands intake.clinical_questions.question_type with DATETIME, DURATION,
 *     and FILE_DOCUMENT_REFERENCE (`promptPhase2.txt` §5.3).
 *  2. Expands data_sharing.data_access_logs.action with DATA_DOWNLOADED and
 *     EXPORT_DENIED for grant-scoped attachment export auditing.
 *  3. Seeds 9 inactive (active=false, auto_execute_enabled=false, unapproved)
 *     retention policy templates covering all 9 data categories so PANEL Tab 8
 *     starts populated for two-person SoD customization & approval.
 */
export class Phase22FinalPolishAndRetentionTemplates1799900002026 implements MigrationInterface {
  name = 'Phase22FinalPolishAndRetentionTemplates1799900002026';

  async up(q: QueryRunner): Promise<void> {
    // 1. Expand ClinicalQuestion.question_type constraint cleanly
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
            AND t.relname = 'clinical_questions'
            AND c.contype = 'c'
            AND pg_get_constraintdef(c.oid) ~ 'question_type'
        LOOP
          EXECUTE format('ALTER TABLE intake.clinical_questions DROP CONSTRAINT %I', r.conname);
        END LOOP;
      END $$;
    `);
    await q.query(`
      ALTER TABLE intake.clinical_questions
        ADD CONSTRAINT chk_clinical_questions_type_v2 CHECK (
          question_type IN (
            'SINGLE_SELECT','MULTI_SELECT','BOOLEAN','NUMBER','SCALE','DATE',
            'DATETIME','DURATION','SHORT_TEXT','LONG_TEXT','STRUCTURED_GROUP',
            'FILE_DOCUMENT_REFERENCE'
          )
        )
    `);

    // 2. Expand DataAccessLog.action constraint for grant-scoped download/export audit
    await q.query(`
      DO $$
      DECLARE r record;
      BEGIN
        FOR r IN
          SELECT c.conname
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
          WHERE n.nspname = 'data_sharing'
            AND t.relname = 'data_access_logs'
            AND c.contype = 'c'
            AND pg_get_constraintdef(c.oid) ~ 'action'
        LOOP
          EXECUTE format('ALTER TABLE data_sharing.data_access_logs DROP CONSTRAINT %I', r.conname);
        END LOOP;
      END $$;
    `);
    await q.query(`
      ALTER TABLE data_sharing.data_access_logs
        ADD CONSTRAINT chk_data_access_logs_action_v2 CHECK (
          action IN (
            'REQUEST_CREATED','GRANT_APPROVED','GRANT_REJECTED','GRANT_REVOKED',
            'GRANT_EXPIRED','DATA_VIEWED','DATA_DOWNLOADED','EXPORT_DENIED',
            'ACCESS_DENIED','ADHERENCE_SUMMARY_VIEWED'
          )
        )
    `);

    // 3. Seed 9 inactive, unapproved Retention Policy templates (zero auto-execution until customized & approved via SoD)
    const templates: Array<{
      key: string;
      category: string;
      fa: string;
      en: string;
      retentionDays: number;
      archiveDays: number;
      mode: string;
      legalBasis: string;
    }> = [
      {
        key: 'template_identity_data',
        category: 'IDENTITY_DATA',
        fa: 'الگوی نگهداری داده‌های هویتی (هماهنگ با مرز حساب فاز ۱)',
        en: 'Identity Data Retention Template (Phase 1 Account Boundary)',
        retentionDays: 2555,
        archiveDays: 1095,
        mode: 'ARCHIVE_ONLY',
        legalBasis: 'Phase 1 Account Lifecycle Coordination',
      },
      {
        key: 'template_matching_intake',
        category: 'MATCHING_INTAKE',
        fa: 'الگوی نگهداری پروفایل تطبیق ناشناس',
        en: 'Matching Intake Retention Template',
        retentionDays: 180,
        archiveDays: 60,
        mode: 'ANONYMIZE',
        legalBasis: 'Data Minimization Policy',
      },
      {
        key: 'template_clinical_answers',
        category: 'CLINICAL_ANSWERS',
        fa: 'الگوی نگهداری پاسخ‌های بالینی و شرح‌حال',
        en: 'Clinical Intake Answers Retention Template',
        retentionDays: 1825,
        archiveDays: 365,
        mode: 'SOFT_REDACT',
        legalBasis: 'Clinical Record Retention Guideline',
      },
      {
        key: 'template_clinical_documents',
        category: 'CLINICAL_DOCUMENTS',
        fa: 'الگوی نگهداری مدارک و پیوست‌های بالینی',
        en: 'Clinical Documents Retention Template',
        retentionDays: 1825,
        archiveDays: 365,
        mode: 'ARCHIVE_ONLY',
        legalBasis: 'Clinical File Governance',
      },
      {
        key: 'template_consent_records',
        category: 'CONSENT_RECORDS',
        fa: 'الگوی نگهداری سوابق رضایت بیمار (فقط بایگانی)',
        en: 'Consent Records Archive-Only Template',
        retentionDays: 3650,
        archiveDays: 730,
        mode: 'ARCHIVE_ONLY',
        legalBasis: 'Legal Consent Proof Preservation',
      },
      {
        key: 'template_data_access_requests',
        category: 'DATA_ACCESS_REQUESTS',
        fa: 'الگوی نگهداری درخواست‌های دسترسی متخصص',
        en: 'Data Access Requests Retention Template',
        retentionDays: 730,
        archiveDays: 180,
        mode: 'ARCHIVE_ONLY',
        legalBasis: 'Access Governance Traceability',
      },
      {
        key: 'template_data_sharing_grants',
        category: 'DATA_SHARING_GRANTS',
        fa: 'الگوی نگهداری مجوزهای اشتراک داده (فقط بایگانی)',
        en: 'Data Sharing Grants Archive-Only Template',
        retentionDays: 3650,
        archiveDays: 730,
        mode: 'ARCHIVE_ONLY',
        legalBasis: 'Legal Authorization Preservation',
      },
      {
        key: 'template_audit_logs',
        category: 'AUDIT_LOGS',
        fa: 'الگوی نگهداری لاگ‌های ممیزی تغییرناپذیر (فقط بایگانی)',
        en: 'Immutable Audit Logs Archive-Only Template',
        retentionDays: 3650,
        archiveDays: 1095,
        mode: 'ARCHIVE_ONLY',
        legalBasis: 'Non-Repudiation Audit Requirement',
      },
      {
        key: 'template_medication_adherence',
        category: 'MEDICATION_ADHERENCE_REFERENCES',
        fa: 'الگوی نگهداری ارجاعات پایبندی دارویی (هماهنگ با مرز فاز ۱)',
        en: 'Medication Adherence References Template (Phase 1 Boundary)',
        retentionDays: 1825,
        archiveDays: 365,
        mode: 'ARCHIVE_ONLY',
        legalBasis: 'Phase 1 Medication Boundary Coordination',
      },
    ];

    for (const tpl of templates) {
      await q.query(
        `INSERT INTO intake.retention_policies
           (policy_key, data_category, title_fa, title_en, retention_days, archive_after_days, deletion_mode, auto_execute_enabled, requires_legal_signoff, legal_basis_reference, active, version, created_by, approved_by, approved_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, false, true, $8, false, 1, NULL, NULL, NULL)
         ON CONFLICT (policy_key) DO NOTHING`,
        [
          tpl.key,
          tpl.category,
          tpl.fa,
          tpl.en,
          tpl.retentionDays,
          tpl.archiveDays,
          tpl.mode,
          tpl.legalBasis,
        ],
      );
    }
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DELETE FROM intake.retention_policies
      WHERE policy_key IN (
        'template_identity_data','template_matching_intake','template_clinical_answers',
        'template_clinical_documents','template_consent_records','template_data_access_requests',
        'template_data_sharing_grants','template_audit_logs','template_medication_adherence'
      )
    `);

    await q.query(`
      ALTER TABLE data_sharing.data_access_logs
        DROP CONSTRAINT IF EXISTS chk_data_access_logs_action_v2,
        ADD CONSTRAINT data_access_logs_action_check CHECK (
          action IN (
            'REQUEST_CREATED','GRANT_APPROVED','GRANT_REJECTED','GRANT_REVOKED',
            'GRANT_EXPIRED','DATA_VIEWED','ACCESS_DENIED','ADHERENCE_SUMMARY_VIEWED'
          )
        )
    `);

    await q.query(`
      DELETE FROM intake.clinical_questions
      WHERE question_type IN ('DATETIME','DURATION','FILE_DOCUMENT_REFERENCE')
    `);
    await q.query(`
      ALTER TABLE intake.clinical_questions
        DROP CONSTRAINT IF EXISTS chk_clinical_questions_type_v2,
        ADD CONSTRAINT clinical_questions_question_type_check CHECK (
          question_type IN (
            'SINGLE_SELECT','MULTI_SELECT','BOOLEAN','NUMBER','SCALE',
            'DATE','SHORT_TEXT','LONG_TEXT','STRUCTURED_GROUP'
          )
        )
    `);
  }
}
