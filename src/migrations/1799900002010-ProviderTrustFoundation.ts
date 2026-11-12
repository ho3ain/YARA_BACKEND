import { MigrationInterface, QueryRunner } from 'typeorm';

/** Additive trust extensions to canonical users/profiles and service_types.
 * No official catalogs, product-policy approvals or historical verification
 * are seeded. Migration 2009 is independent and must not be auto-applied.
 * down is for a dedicated test/approved rollback ONLY: it removes new data. */
export class ProviderTrustFoundation1799900002010 implements MigrationInterface {
  name = 'ProviderTrustFoundation1799900002010';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE user_profiles.provider_applications (
      application_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id uuid NOT NULL UNIQUE REFERENCES auth.users(user_id) ON DELETE RESTRICT,
      provider_type varchar(16) NOT NULL CHECK(provider_type IN ('doctor','pharmacist')),
      state varchar(24) NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','SUBMITTED','REVIEW_QUEUE','UNDER_REVIEW','APPROVED','NEEDS_CORRECTION','REJECTED','ESCALATED')),
      version int NOT NULL DEFAULT 0 CHECK(version>=0), revision int NOT NULL DEFAULT 0 CHECK(revision>=0),
      approved_revision int CHECK(approved_revision>0 AND approved_revision<=revision),
      eligibility_status varchar(16) NOT NULL DEFAULT 'active' CHECK(eligibility_status IN ('active','suspended','revoked')),
      draft_encrypted text NOT NULL, license_fingerprint varchar(64),
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(application_id,user_id)
    )`);
    await q.query(
      `CREATE UNIQUE INDEX provider_license_identity ON user_profiles.provider_applications(provider_type,license_fingerprint) WHERE license_fingerprint IS NOT NULL`,
    );
    await q.query(
      `CREATE INDEX provider_review_queue ON user_profiles.provider_applications(state,updated_at,application_id)`,
    );
    await q.query(`CREATE TABLE user_profiles.provider_submissions (
      submission_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), application_id uuid NOT NULL,
      user_id uuid NOT NULL, revision int NOT NULL CHECK(revision>0), payload_encrypted text NOT NULL,
      fingerprint varchar(64) NOT NULL, submitted_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY(application_id,user_id) REFERENCES user_profiles.provider_applications(application_id,user_id),
      UNIQUE(application_id,revision)
    )`);
    await q.query(`CREATE TABLE user_profiles.provider_documents (
      document_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), user_id uuid NOT NULL, application_id uuid NOT NULL,
      dimension varchar(24) NOT NULL CHECK(dimension IN ('identity','credential','qualification','specialty','subspecialty','declared_area','practice_location')),
      mime_type varchar(40) NOT NULL CHECK(mime_type='image/webp'), size_bytes int NOT NULL CHECK(size_bytes BETWEEN 1 AND 3145728),
      sha256 varchar(64) NOT NULL, processing varchar(40) NOT NULL CHECK(processing='sanitized_image'),
      content_encrypted text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY(application_id,user_id) REFERENCES user_profiles.provider_applications(application_id,user_id), UNIQUE(user_id,sha256)
    )`);
    await q.query(`CREATE TABLE user_profiles.provider_catalog (
      entry_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), kind varchar(20) NOT NULL CHECK(kind IN ('specialty','subspecialty','qualification','declared_area')),
      key varchar(80) NOT NULL, provider_type varchar(16) NOT NULL CHECK(provider_type IN ('doctor','pharmacist')),
      label_fa varchar(160) NOT NULL CHECK(length(trim(label_fa))>0), label_en varchar(160) NOT NULL,
      parent_id uuid REFERENCES user_profiles.provider_catalog(entry_id) ON DELETE RESTRICT,
      evidence_required boolean NOT NULL DEFAULT true, source_reference varchar(500) NOT NULL DEFAULT '',
      status varchar(16) NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','inactive')),
      version int NOT NULL DEFAULT 1 CHECK(version>0), updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(kind,key), CHECK(status<>'active' OR length(trim(source_reference))>0), CHECK(parent_id IS NULL OR parent_id<>entry_id)
    )`);
    await q.query(
      `CREATE INDEX provider_catalog_lookup ON user_profiles.provider_catalog(kind,provider_type,status,label_fa,entry_id)`,
    );
    await q.query(`CREATE TABLE user_profiles.provider_governance_policies (
      policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), key varchar(40) NOT NULL CHECK(key IN ('review','location','public_profile','expiry')),
      version int NOT NULL CHECK(version>0), config jsonb NOT NULL CHECK(jsonb_typeof(config)='object'),
      status varchar(16) NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','approved','retired')),
      approved_by uuid REFERENCES auth.users(user_id), approval_reference varchar(500), approved_at timestamptz,
      UNIQUE(key,version), CHECK(status<>'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND length(trim(approval_reference))>0))
    )`);
    await q.query(
      `CREATE UNIQUE INDEX provider_governance_current ON user_profiles.provider_governance_policies(key) WHERE status='approved'`,
    );
    await q.query(`CREATE TABLE user_profiles.provider_claims (
      claim_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), user_id uuid NOT NULL, application_id uuid NOT NULL,
      revision int NOT NULL, dimension varchar(24) NOT NULL CHECK(dimension IN ('identity','credential','qualification','specialty','subspecialty','declared_area','practice_location')),
      catalog_entry_id uuid REFERENCES user_profiles.provider_catalog(entry_id) ON DELETE RESTRICT, catalog_version int,
      value_encrypted text NOT NULL, document_ids uuid[] NOT NULL DEFAULT '{}',
      status varchar(20) NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','under_review','verified','rejected','expired','revoked')),
      provenance varchar(30) NOT NULL DEFAULT 'self_declared' CHECK(provenance IN ('self_declared','human_reviewed')),
      valid_from timestamptz, expires_at timestamptz, reviewed_by uuid REFERENCES auth.users(user_id), version int NOT NULL DEFAULT 0 CHECK(version>=0),
      FOREIGN KEY(application_id,user_id) REFERENCES user_profiles.provider_applications(application_id,user_id),
      FOREIGN KEY(application_id,revision) REFERENCES user_profiles.provider_submissions(application_id,revision),
      CHECK(expires_at IS NULL OR valid_from IS NULL OR expires_at>valid_from),
      CHECK(status<>'verified' OR (reviewed_by IS NOT NULL AND provenance='human_reviewed' AND valid_from IS NOT NULL)),
      CHECK(status<>'verified' OR dimension<>'credential' OR expires_at IS NOT NULL),
      CHECK(reviewed_by IS NULL OR reviewed_by<>user_id)
    )`);
    await q.query(
      `CREATE INDEX provider_claim_live ON user_profiles.provider_claims(user_id,revision,status,dimension,expires_at)`,
    );
    await q.query(`CREATE TABLE user_profiles.provider_reviews (
      review_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), application_id uuid NOT NULL, user_id uuid NOT NULL,
      claim_id uuid REFERENCES user_profiles.provider_claims(claim_id), revision int NOT NULL,
      reviewer_id uuid NOT NULL REFERENCES auth.users(user_id), reviewer_role varchar(30) NOT NULL, authority varchar(100) NOT NULL,
      previous_state varchar(30) NOT NULL, new_state varchar(30) NOT NULL,
      reason varchar(1000) NOT NULL CHECK(length(trim(reason))>=3), evidence_source varchar(500) NOT NULL CHECK(length(trim(evidence_source))>=3),
      document_ids uuid[] NOT NULL DEFAULT '{}', valid_from timestamptz, expires_at timestamptz,
      policy_id uuid REFERENCES user_profiles.provider_governance_policies(policy_id), created_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY(application_id,user_id) REFERENCES user_profiles.provider_applications(application_id,user_id), CHECK(reviewer_id<>user_id)
    )`);
    await q.query(
      `CREATE INDEX provider_review_history ON user_profiles.provider_reviews(application_id,revision,created_at,review_id)`,
    );
    await q.query(`CREATE TABLE user_profiles.provider_service_requirements (
      requirement_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), service_type_id uuid NOT NULL UNIQUE REFERENCES service_case.service_types(service_type_id) ON DELETE RESTRICT,
      provider_type varchar(16) NOT NULL CHECK(provider_type IN ('doctor','pharmacist')), description text NOT NULL,
      required_entry_ids uuid[] NOT NULL DEFAULT '{}', consultation_mode varchar(50) NOT NULL,
      duration_minutes int CHECK(duration_minutes>0), prerequisites text[] NOT NULL DEFAULT '{}',
      intake_schema_id uuid REFERENCES service_case.case_form_schemas(form_schema_id), safety_reference varchar(500),
      source_reference varchar(500) NOT NULL, status varchar(16) NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','inactive')),
      version int NOT NULL DEFAULT 1 CHECK(version>0), CHECK(status<>'active' OR length(trim(source_reference))>0)
    )`);
    await q.query(`CREATE TABLE user_profiles.provider_service_authorizations (
      authorization_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), user_id uuid NOT NULL, application_id uuid NOT NULL,
      service_type_id uuid NOT NULL REFERENCES service_case.service_types(service_type_id) ON DELETE RESTRICT,
      requirement_version int NOT NULL CHECK(requirement_version>0), claim_ids uuid[] NOT NULL,
      status varchar(16) NOT NULL CHECK(status IN ('authorized','suspended','revoked')), expires_at timestamptz NOT NULL,
      approved_by uuid NOT NULL REFERENCES auth.users(user_id), reason varchar(1000) NOT NULL CHECK(length(trim(reason))>=3),
      version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(user_id,service_type_id),
      FOREIGN KEY(application_id,user_id) REFERENCES user_profiles.provider_applications(application_id,user_id), CHECK(approved_by<>user_id)
    )`);
    // Live canonical permissions; never rely on JWT claims or application role settings.
    await q.query(`CREATE FUNCTION user_profiles.provider_has_permission(code text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS(SELECT 1 FROM auth.users u JOIN auth.role_permissions rp ON rp.role=u.role
        JOIN auth.permissions p ON p.permission_id=rp.permission_id
        WHERE u.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND u.status='active' AND p.code=$1)
    $$`);
    const actor = `NULLIF(current_setting('app.user_id',true),'')::uuid`;
    const staff = `user_profiles.provider_has_permission('provider.review.read')`;
    const ops = `current_setting('app.rls_service',true) IN ('pharmacist-ops','consultation-lifecycle-ops')`;
    for (const table of [
      'provider_applications',
      'provider_submissions',
      'provider_documents',
      'provider_claims',
      'provider_reviews',
      'provider_service_authorizations',
    ]) {
      await q.query(
        `ALTER TABLE user_profiles.${table} ENABLE ROW LEVEL SECURITY`,
      );
      await q.query(
        `ALTER TABLE user_profiles.${table} FORCE ROW LEVEL SECURITY`,
      );
      const system = [
        'provider_applications',
        'provider_claims',
        'provider_service_authorizations',
      ].includes(table)
        ? ` OR (${ops})`
        : '';
      const readStaff =
        table === 'provider_documents'
          ? `user_profiles.provider_has_permission('provider.document.read')`
          : staff;
      await q.query(
        `CREATE POLICY provider_read ON user_profiles.${table} FOR SELECT USING(user_id=${actor} OR ${readStaff}${system})`,
      );
      const permission =
        table === 'provider_service_authorizations'
          ? 'provider.authorization.manage'
          : 'provider.review.work';
      const ownerInsert = [
        'provider_applications',
        'provider_submissions',
        'provider_documents',
        'provider_claims',
      ].includes(table)
        ? `(user_id=${actor}${table === 'provider_claims' ? " AND status='submitted' AND provenance='self_declared' AND reviewed_by IS NULL AND valid_from IS NULL AND expires_at IS NULL" : table === 'provider_applications' ? " AND state='DRAFT' AND approved_revision IS NULL AND eligibility_status='active' AND revision=0 AND version=0" : ''}) OR `
        : '';
      await q.query(
        `CREATE POLICY provider_insert ON user_profiles.${table} FOR INSERT WITH CHECK((${ownerInsert}user_profiles.provider_has_permission('${permission}'))${table === 'provider_reviews' ? ` AND reviewer_id=${actor} AND user_id<>${actor}` : table === 'provider_service_authorizations' ? ` AND approved_by=${actor} AND user_id<>${actor}` : ''})`,
      );
      if (
        [
          'provider_applications',
          'provider_claims',
          'provider_service_authorizations',
        ].includes(table)
      ) {
        const ownerUpdate =
          table === 'provider_applications' ? `user_id=${actor} OR ` : '';
        await q.query(
          `CREATE POLICY provider_update ON user_profiles.${table} FOR UPDATE USING(${ownerUpdate}user_profiles.provider_has_permission('${permission}')) WITH CHECK(${ownerUpdate}user_profiles.provider_has_permission('${permission}'))`,
        );
      }
    }
    for (const table of [
      'provider_catalog',
      'provider_service_requirements',
      'provider_governance_policies',
    ]) {
      await q.query(
        `ALTER TABLE user_profiles.${table} ENABLE ROW LEVEL SECURITY`,
      );
      await q.query(
        `ALTER TABLE user_profiles.${table} FORCE ROW LEVEL SECURITY`,
      );
      await q.query(
        `CREATE POLICY provider_reference_read ON user_profiles.${table} FOR SELECT USING(EXISTS(SELECT 1 FROM auth.users u WHERE u.user_id=${actor} AND u.status='active') OR (${ops}))`,
      );
      if (table !== 'provider_governance_policies') {
        await q.query(
          `CREATE POLICY provider_reference_write ON user_profiles.${table} FOR ALL USING(user_profiles.provider_has_permission('provider.catalog.manage')) WITH CHECK(user_profiles.provider_has_permission('provider.catalog.manage'))`,
        );
      }
    }
    await q.query(
      `CREATE FUNCTION user_profiles.provider_immutable_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'IMMUTABLE_PROVIDER_EVIDENCE'; END $$`,
    );
    for (const t of [
      'provider_submissions',
      'provider_reviews',
      'provider_documents',
    ]) {
      await q.query(
        `CREATE TRIGGER provider_immutable BEFORE UPDATE OR DELETE ON user_profiles.${t} FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_immutable_evidence()`,
      );
    }
    // Owner draft updates cannot forge review/eligibility or change identity.
    await q.query(`CREATE FUNCTION user_profiles.provider_application_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.application_id<>OLD.application_id OR NEW.user_id<>OLD.user_id OR NEW.provider_type<>OLD.provider_type THEN
        RAISE EXCEPTION 'PROVIDER_IDENTITY_IMMUTABLE';
      END IF;
      IF NEW.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid THEN
        IF NEW.approved_revision IS DISTINCT FROM OLD.approved_revision OR NEW.eligibility_status<>OLD.eligibility_status
          OR NOT (NEW.state=OLD.state OR (OLD.state IN ('DRAFT','NEEDS_CORRECTION','APPROVED') AND NEW.state='SUBMITTED')) THEN
          RAISE EXCEPTION 'OWNER_CANNOT_REVIEW';
        END IF;
        IF OLD.state NOT IN ('DRAFT','NEEDS_CORRECTION','APPROVED') THEN RAISE EXCEPTION 'APPLICATION_NOT_EDITABLE'; END IF;
      END IF;
      IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'APPLICATION_VERSION_REQUIRED'; END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `CREATE TRIGGER provider_application_boundary BEFORE UPDATE ON user_profiles.provider_applications FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_application_boundary()`,
    );
    // Credential validity extends the existing credential model; no made-up backfill dates.
    await q.query(
      `ALTER TABLE pharmacist_services.credentials ADD COLUMN valid_from timestamptz, ADD COLUMN expires_at timestamptz, ADD COLUMN revoked_at timestamptz, ADD CONSTRAINT provider_credential_validity CHECK(expires_at IS NULL OR valid_from IS NULL OR expires_at>valid_from)`,
    );
    const codes = [
      'provider.review.read',
      'provider.review.work',
      'provider.document.read',
      'provider.review.approve',
      'provider.catalog.manage',
      'provider.authorization.manage',
    ];
    for (const code of codes) {
      await q.query(
        `INSERT INTO auth.permissions(code,description) VALUES($1,$1) ON CONFLICT(code) DO NOTHING`,
        [code],
      );
      const roles =
        code === 'provider.review.approve'
          ? ['super_admin']
          : ['admin', 'super_admin'];
      await q.query(
        `INSERT INTO auth.role_permissions(role,permission_id) SELECT r,permission_id FROM auth.permissions CROSS JOIN unnest($2::text[]) r WHERE code=$1 ON CONFLICT DO NOTHING`,
        [code, roles],
      );
    }
    // One reusable invariant for HTTP, jobs and legacy acceptance. No approved
    // governance row or unknown essential validity => false, never a legacy fallback.
    await q.query(`CREATE FUNCTION user_profiles.provider_is_eligible(provider uuid, service uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS(SELECT 1 FROM user_profiles.provider_applications a JOIN auth.users u ON u.user_id=a.user_id
       WHERE a.user_id=provider AND u.status='active' AND u.role=a.provider_type AND a.eligibility_status='active' AND a.approved_revision IS NOT NULL
        AND EXISTS(SELECT 1 FROM user_profiles.provider_governance_policies WHERE key='review' AND status='approved')
        AND EXISTS(SELECT 1 FROM user_profiles.provider_governance_policies WHERE key='expiry' AND status='approved')
        AND ((a.provider_type='doctor' AND EXISTS(SELECT 1 FROM user_profiles.doctors d WHERE d.user_id=provider AND d.verification_status='APPROVED')) OR (a.provider_type='pharmacist' AND EXISTS(SELECT 1 FROM user_profiles.pharmacists ph WHERE ph.user_id=provider)))
        AND EXISTS(SELECT 1 FROM user_profiles.provider_claims c WHERE c.user_id=provider AND c.revision=a.approved_revision AND c.dimension='identity' AND c.status='verified' AND c.valid_from<=now() AND (c.expires_at IS NULL OR c.expires_at>now()))
        AND EXISTS(SELECT 1 FROM user_profiles.provider_claims c WHERE c.user_id=provider AND c.revision=a.approved_revision AND c.dimension='credential' AND c.status='verified' AND c.valid_from<=now() AND c.expires_at>now())
        AND (service IS NULL OR EXISTS(SELECT 1 FROM user_profiles.provider_service_authorizations sa
          JOIN user_profiles.provider_service_requirements req ON req.service_type_id=sa.service_type_id
          JOIN service_case.service_types st ON st.service_type_id=req.service_type_id
          WHERE sa.user_id=provider AND sa.service_type_id=service AND sa.status='authorized' AND sa.expires_at>now()
           AND req.status='active' AND req.provider_type=a.provider_type AND req.version=sa.requirement_version
           AND st.active=true AND st.approval_status='product_approved'
           AND NOT EXISTS(SELECT 1 FROM unnest(sa.claim_ids) cid WHERE NOT EXISTS(SELECT 1 FROM user_profiles.provider_claims c WHERE c.claim_id=cid AND c.user_id=provider AND c.status='verified' AND c.revision=a.approved_revision AND c.valid_from<=now() AND (c.expires_at IS NULL OR c.expires_at>now())))
           AND NOT EXISTS(SELECT 1 FROM unnest(req.required_entry_ids) eid WHERE NOT EXISTS(SELECT 1 FROM user_profiles.provider_claims c JOIN user_profiles.provider_catalog cat ON cat.entry_id=c.catalog_entry_id AND cat.version=c.catalog_version AND cat.status='active' WHERE c.user_id=provider AND c.catalog_entry_id=eid AND c.claim_id=ANY(sa.claim_ids) AND c.status='verified' AND c.revision=a.approved_revision AND c.valid_from<=now() AND (c.expires_at IS NULL OR c.expires_at>now())))
        )))
    $$`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP FUNCTION user_profiles.provider_is_eligible(uuid,uuid)`,
    );
    for (const t of [
      'provider_service_authorizations',
      'provider_service_requirements',
      'provider_reviews',
      'provider_claims',
      'provider_governance_policies',
      'provider_catalog',
      'provider_documents',
      'provider_submissions',
      'provider_applications',
    ])
      await q.query(`DROP TABLE user_profiles.${t}`);
    await q.query(`DROP FUNCTION user_profiles.provider_has_permission(text)`);
    await q.query(`DROP FUNCTION user_profiles.provider_immutable_evidence()`);
    await q.query(
      `DROP FUNCTION user_profiles.provider_application_boundary()`,
    );
    await q.query(
      `ALTER TABLE pharmacist_services.credentials DROP CONSTRAINT provider_credential_validity, DROP COLUMN valid_from, DROP COLUMN expires_at, DROP COLUMN revoked_at`,
    );
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN(SELECT permission_id FROM auth.permissions WHERE code IN ('provider.review.read','provider.review.work','provider.document.read','provider.review.approve','provider.catalog.manage','provider.authorization.manage'))`,
    );
    await q.query(
      `DELETE FROM auth.permissions WHERE code IN ('provider.review.read','provider.review.work','provider.document.read','provider.review.approve','provider.catalog.manage','provider.authorization.manage')`,
    );
  }
}
