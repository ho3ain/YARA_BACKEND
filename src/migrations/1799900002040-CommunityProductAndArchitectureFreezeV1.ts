import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Community Product and Architecture Freeze v1.0
 *
 * Implements:
 * 1. community.community_moderation_cases — Case management aggregating reports and review tasks
 * 2. community.community_reports.case_id — Relational foreign key linking reports to cases
 * 3. community.community_scientific_reviews — Relational history for revision-scoped peer reviews
 * 4. community.community_reference_validations — Cached and resolved bibliographic references
 * 5. community.community_doctor_credentials — Professional credential lifecycle and verified badge status
 * 6. Expanded post types, capabilities, and SEO gates on community schema
 * 7. Row Level Security (FORCE RLS) on all new tables with community-ops context
 */
export class CommunityProductAndArchitectureFreezeV11799900002040
  implements MigrationInterface
{
  name = 'CommunityProductAndArchitectureFreezeV11799900002040';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. Create Moderation Cases Table ─────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_moderation_cases (
        case_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        community_id uuid REFERENCES community.communities(community_id) ON DELETE CASCADE,
        target_type varchar(30) NOT NULL
          CHECK (target_type IN ('POST', 'COMMENT', 'COMMUNITY', 'MEMBER')),
        target_id uuid NOT NULL,
        risk_category varchar(50) NOT NULL DEFAULT 'STANDARD'
          CHECK (risk_category IN (
            'STANDARD', 'USER_SAFETY', 'URGENT_PRIVACY', 'CLINICAL_SAFETY',
            'CREDENTIAL_REVIEW', 'TRUST_AND_SAFETY', 'IMMEDIATE_ESCALATION'
          )),
        status varchar(30) NOT NULL DEFAULT 'OPEN'
          CHECK (status IN (
            'OPEN', 'TRIAGED', 'ASSIGNED', 'UNDER_REVIEW',
            'AWAITING_INFORMATION', 'ACTIONED', 'REJECTED', 'CLOSED', 'REOPENED'
          )),
        priority varchar(20) NOT NULL DEFAULT 'MEDIUM'
          CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
        assigned_to uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        assigned_at timestamptz,
        reports_count int NOT NULL DEFAULT 1 CHECK (reports_count >= 1),
        internal_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
        evidence_summary text,
        decision varchar(40),
        decision_reason text,
        action_id uuid,
        sla_target_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        closed_at timestamptz,
        closed_by uuid REFERENCES auth.users(user_id)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_mod_cases_target
      ON community.community_moderation_cases (target_type, target_id);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_mod_cases_status_priority
      ON community.community_moderation_cases (status, priority, created_at DESC);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_mod_cases_assigned
      ON community.community_moderation_cases (assigned_to, status);
    `);

    // ── 2. Link Reports to Cases ─────────────────────────────────────
    await q.query(`
      ALTER TABLE community.community_reports
      ADD COLUMN IF NOT EXISTS case_id uuid REFERENCES community.community_moderation_cases(case_id) ON DELETE SET NULL;
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_reports_case_id
      ON community.community_reports (case_id);
    `);

    // ── 3. Create Scientific Reviews Relational Table ─────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_scientific_reviews (
        review_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        post_id uuid NOT NULL REFERENCES community.community_posts(post_id) ON DELETE CASCADE,
        revision_id uuid,
        revision_number int NOT NULL DEFAULT 1,
        reviewer_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        reviewer_name varchar(200) NOT NULL,
        reviewer_specialty varchar(150) NOT NULL,
        reviewer_credentials varchar(200),
        decision varchar(30) NOT NULL
          CHECK (decision IN ('APPROVED', 'REJECTED', 'REVISION_REQUESTED')),
        review_scope varchar(100) NOT NULL DEFAULT 'FULL_EVALUATION'
          CHECK (review_scope IN ('FULL_EVALUATION', 'CLINICAL_CLAIMS_ONLY', 'REFERENCES_ONLY', 'METHODOLOGY')),
        review_notes text NOT NULL,
        conflict_of_interest_declared boolean NOT NULL DEFAULT false,
        conflict_of_interest_notes text,
        policy_version varchar(32) NOT NULL DEFAULT 'v1.0',
        status varchar(30) NOT NULL DEFAULT 'COMPLETED'
          CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'SUPERSEDED', 'REVOKED')),
        reviewed_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_scientific_reviews_post_rev
      ON community.community_scientific_reviews (post_id, revision_number, decision);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_scientific_reviews_reviewer
      ON community.community_scientific_reviews (reviewer_id, decision);
    `);

    // ── 4. Create Reference Validations Table ─────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_reference_validations (
        reference_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        raw_identifier varchar(255) NOT NULL,
        identifier_type varchar(30) NOT NULL CHECK (identifier_type IN ('DOI', 'PMID', 'URL', 'GENERAL')),
        doi varchar(200),
        pmid varchar(30),
        url text,
        title text NOT NULL,
        authors text[] NOT NULL DEFAULT '{}',
        journal varchar(255),
        publication_year int,
        evidence_type varchar(50) NOT NULL DEFAULT 'GENERAL_REFERENCE',
        validation_status varchar(40) NOT NULL DEFAULT 'UNVERIFIED'
          CHECK (validation_status IN (
            'UNVERIFIED', 'FORMAT_VALID', 'RESOLVED', 'METADATA_MISMATCH',
            'RETRACTED', 'UNAVAILABLE', 'MANUAL_REVIEW_REQUIRED'
          )),
        is_retracted boolean NOT NULL DEFAULT false,
        normalized_metadata jsonb,
        raw_provider_response jsonb,
        provider_name varchar(50) NOT NULL DEFAULT 'INTERNAL_CACHE',
        last_checked_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_ref_validations_doi ON community.community_reference_validations (doi) WHERE doi IS NOT NULL;
      CREATE INDEX IF NOT EXISTS ix_ref_validations_pmid ON community.community_reference_validations (pmid) WHERE pmid IS NOT NULL;
      CREATE INDEX IF NOT EXISTS ix_ref_validations_status ON community.community_reference_validations (validation_status);
    `);

    // ── 5. Create Doctor Professional Credentials Table ───────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_doctor_credentials (
        credential_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        professional_category varchar(50) NOT NULL DEFAULT 'DOCTOR'
          CHECK (professional_category IN ('DOCTOR', 'PHARMACIST', 'NURSE', 'PSYCHOLOGIST', 'OTHER')),
        license_number varchar(100) NOT NULL,
        specialty varchar(150) NOT NULL,
        sub_specialties text[] NOT NULL DEFAULT '{}',
        issuing_authority varchar(200) NOT NULL DEFAULT 'IRAN_MEDICAL_COUNCIL',
        verification_status varchar(40) NOT NULL DEFAULT 'PENDING_VERIFICATION'
          CHECK (verification_status IN (
            'NOT_SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED',
            'REJECTED', 'EXPIRED', 'SUSPENDED', 'REVOKED'
          )),
        valid_from timestamptz,
        expires_at timestamptz,
        verified_at timestamptz,
        verified_by uuid REFERENCES auth.users(user_id),
        rejection_reason text,
        suspension_reason text,
        status_history jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, license_number)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_doctor_credentials_user_status
      ON community.community_doctor_credentials (user_id, verification_status);
    `);

    // ── 6. Add SEO & Safety Eligibility Columns to Posts ─────────────
    await q.query(`
      ALTER TABLE community.community_posts
      ADD COLUMN IF NOT EXISTS is_seo_approved boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS is_quality_approved boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS is_safety_approved boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS is_sponsored boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS sponsor_name varchar(150),
      ADD COLUMN IF NOT EXISTS conflict_of_interest_declaration text;
    `);

    // ── 7. Enforce Row-Level Security on New Tables ────────────────────
    const newTables = [
      'community_moderation_cases',
      'community_scientific_reviews',
      'community_reference_validations',
      'community_doctor_credentials',
    ];

    for (const t of newTables) {
      await q.query(`ALTER TABLE community.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE community.${t} FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY ${t}_read_v1 ON community.${t}
        FOR SELECT USING (
          NULLIF(current_setting('app.rls_service', true), '') IN ('community-ops', 'consultation-lifecycle-ops')
        )
      `);
      await q.query(`
        CREATE POLICY ${t}_write_v1 ON community.${t}
        FOR ALL USING (
          NULLIF(current_setting('app.rls_service', true), '') IN ('community-ops', 'consultation-lifecycle-ops')
        ) WITH CHECK (
          NULLIF(current_setting('app.rls_service', true), '') IN ('community-ops', 'consultation-lifecycle-ops')
        )
      `);
    }

    // ── 8. Seed New Capabilities & Permissions ────────────────────────
    await q.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES
        ('community.case.review', 'Triage, assign, and adjudicate moderation cases'),
        ('community.scientific.review', 'Perform scientific peer reviews on assigned clinical revisions'),
        ('community.credentials.manage', 'Verify, renew, suspend, and revoke professional credentials'),
        ('community.seo.manage', 'Govern SEO indexability gates, canonical URLs, and sitemap exclusions')
      ON CONFLICT (code) DO NOTHING;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS community.community_doctor_credentials CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_reference_validations CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_scientific_reviews CASCADE;`);
    await q.query(`ALTER TABLE community.community_reports DROP COLUMN IF EXISTS case_id;`);
    await q.query(`DROP TABLE IF EXISTS community.community_moderation_cases CASCADE;`);
    await q.query(`
      ALTER TABLE community.community_posts
      DROP COLUMN IF EXISTS conflict_of_interest_declaration,
      DROP COLUMN IF EXISTS sponsor_name,
      DROP COLUMN IF EXISTS is_sponsored,
      DROP COLUMN IF EXISTS is_safety_approved,
      DROP COLUMN IF EXISTS is_quality_approved,
      DROP COLUMN IF EXISTS is_seo_approved;
    `);
  }
}
