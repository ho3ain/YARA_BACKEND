import { MigrationInterface, QueryRunner } from 'typeorm';

/** Explicit PANEL registration channel and opt-in public projection.
 * No users, catalog values, official sources or published profiles are seeded.
 * The projection is built from current canonical authority, not copied claims. */
export class ProviderPanelRegistrationAndPublicProfile1799900002020 implements MigrationInterface {
  name = 'ProviderPanelRegistrationAndPublicProfile1799900002020';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE auth.provider_registration_channels (
      user_id uuid PRIMARY KEY REFERENCES auth.users(user_id) ON DELETE RESTRICT,
      provider_type varchar(16) NOT NULL CHECK(provider_type IN ('doctor','pharmacist')),
      channel varchar(20) NOT NULL DEFAULT 'panel' CHECK(channel='panel'),
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(user_id,provider_type)
    )`);
    await q.query(
      'ALTER TABLE auth.provider_registration_channels ENABLE ROW LEVEL SECURITY',
    );
    await q.query(
      'ALTER TABLE auth.provider_registration_channels FORCE ROW LEVEL SECURITY',
    );
    await q.query(
      `CREATE POLICY provider_channel_owner ON auth.provider_registration_channels FOR SELECT USING(user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)`,
    );
    await q.query(
      `CREATE POLICY provider_channel_service ON auth.provider_registration_channels FOR SELECT USING(NULLIF(current_setting('app.rls_service',true),'')='consultation-lifecycle-ops')`,
    );
    await q.query(
      `CREATE POLICY provider_channel_insert ON auth.provider_registration_channels FOR INSERT WITH CHECK(
        channel='panel' AND NULLIF(current_setting('app.provider_registration',true),'')='panel'
        AND EXISTS(SELECT 1 FROM auth.users u WHERE u.user_id=auth.provider_registration_channels.user_id
          AND u.status='active' AND u.role=auth.provider_registration_channels.provider_type)
      )`,
    );

    const dimensions =
      "'identity','credential','qualification','specialty','subspecialty','declared_area','practice_location','education','experience','language','practice_center'";
    await q.query(
      `ALTER TABLE user_profiles.provider_claims DROP CONSTRAINT provider_claims_dimension_check`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_claims ADD CONSTRAINT provider_claims_dimension_check CHECK(dimension IN (${dimensions}))`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_documents DROP CONSTRAINT provider_documents_dimension_check`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_documents ADD CONSTRAINT provider_documents_dimension_check CHECK(dimension IN (${dimensions}))`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_catalog DROP CONSTRAINT provider_catalog_kind_check`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_catalog ADD CONSTRAINT provider_catalog_kind_check CHECK(kind IN ('specialty','subspecialty','qualification','declared_area','practice_center'))`,
    );

    await q.query(`CREATE OR REPLACE FUNCTION user_profiles.provider_claim_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.claim_id<>OLD.claim_id OR NEW.user_id<>OLD.user_id OR NEW.application_id<>OLD.application_id OR NEW.revision<>OLD.revision
        OR NEW.dimension<>OLD.dimension OR NEW.catalog_entry_id IS DISTINCT FROM OLD.catalog_entry_id OR NEW.catalog_version IS DISTINCT FROM OLD.catalog_version
        OR NEW.value_encrypted<>OLD.value_encrypted OR NEW.document_ids<>OLD.document_ids THEN RAISE EXCEPTION 'CLAIM_EVIDENCE_IMMUTABLE'; END IF;
      IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'CLAIM_VERSION_REQUIRED'; END IF;
      IF NOT user_profiles.provider_has_permission('provider.review.approve') OR NEW.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        OR NEW.reviewed_by IS DISTINCT FROM NULLIF(current_setting('app.user_id',true),'')::uuid THEN RAISE EXCEPTION 'CLAIM_REVIEW_AUTHORITY_REQUIRED'; END IF;
      IF NEW.dimension IN ('practice_location','experience','language','declared_area') AND NEW.status='verified' THEN RAISE EXCEPTION 'SELF_DECLARED_CLAIM_CANNOT_BE_VERIFIED'; END IF;
      IF NEW.status='verified' AND NEW.dimension IN ('identity','credential','education','practice_center') AND cardinality(NEW.document_ids)=0 THEN RAISE EXCEPTION 'PRIVATE_EVIDENCE_REQUIRED'; END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `ALTER TABLE user_profiles.provider_claims ADD CONSTRAINT provider_claim_verified_evidence_required CHECK(status<>'verified' OR dimension NOT IN ('identity','credential','education','practice_center') OR cardinality(document_ids)>0)`,
    );
    await q.query(`CREATE TABLE user_profiles.provider_public_profiles (
      user_id uuid PRIMARY KEY REFERENCES auth.users(user_id) ON DELETE RESTRICT,
      application_id uuid NOT NULL REFERENCES user_profiles.provider_applications(application_id) ON DELETE RESTRICT,
      published boolean NOT NULL DEFAULT false,
      version int NOT NULL DEFAULT 0 CHECK(version>=0),
      consent_text varchar(500) NOT NULL DEFAULT '',
      consent_at timestamptz,
      headline varchar(160) NOT NULL DEFAULT '',
      about text NOT NULL DEFAULT '',
      city varchar(100) NOT NULL DEFAULT '',
      languages text[] NOT NULL DEFAULT '{}'::text[],
      experience jsonb NOT NULL DEFAULT '[]'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK(NOT published OR (consent_at IS NOT NULL AND length(trim(consent_text))>=3)),
      CHECK(jsonb_typeof(experience)='array'),
      CHECK(array_length(languages,1) IS NULL OR array_length(languages,1)<=20),
      CHECK(jsonb_array_length(experience)<=50)
    )`);
    await q.query(`CREATE TABLE user_profiles.provider_public_profile_revisions (
      revision_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
      version int NOT NULL CHECK(version>0),
      snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
      changed_by uuid NOT NULL REFERENCES auth.users(user_id),
      reason varchar(1000) NOT NULL CHECK(length(trim(reason))>=3),
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(user_id,version)
    )`);
    for (const table of [
      'provider_public_profiles',
      'provider_public_profile_revisions',
    ]) {
      await q.query(
        `ALTER TABLE user_profiles.${table} ENABLE ROW LEVEL SECURITY`,
      );
      await q.query(
        `ALTER TABLE user_profiles.${table} FORCE ROW LEVEL SECURITY`,
      );
    }
    await q.query(
      `CREATE POLICY provider_public_owner_all ON user_profiles.provider_public_profiles FOR ALL USING(user_id=NULLIF(current_setting('app.user_id',true),'')::uuid) WITH CHECK(user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)`,
    );
    await q.query(
      `CREATE POLICY provider_public_directory_read ON user_profiles.provider_public_profiles FOR SELECT USING(published AND NULLIF(current_setting('app.rls_service',true),'')='consultation-lifecycle-ops')`,
    );
    await q.query(
      `CREATE POLICY provider_public_history_owner ON user_profiles.provider_public_profile_revisions FOR SELECT USING(user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)`,
    );
    await q.query(
      `CREATE POLICY provider_public_history_insert ON user_profiles.provider_public_profile_revisions FOR INSERT WITH CHECK(user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND changed_by=NULLIF(current_setting('app.user_id',true),'')::uuid)`,
    );
    await q.query(
      `CREATE TRIGGER provider_public_history_immutable BEFORE UPDATE OR DELETE ON user_profiles.provider_public_profile_revisions FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_immutable_evidence()`,
    );
    await q.query(`CREATE FUNCTION user_profiles.provider_public_profile_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.user_id<>OLD.user_id OR NEW.application_id<>OLD.application_id THEN RAISE EXCEPTION 'PUBLIC_PROFILE_IDENTITY_IMMUTABLE'; END IF;
      IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'PUBLIC_PROFILE_VERSION_REQUIRED'; END IF;
      IF NEW.published AND NEW.consent_at IS NULL THEN RAISE EXCEPTION 'EXPLICIT_PUBLICATION_CONSENT_REQUIRED'; END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `CREATE TRIGGER provider_public_profile_boundary BEFORE UPDATE ON user_profiles.provider_public_profiles FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_public_profile_boundary()`,
    );
    await q.query(
      `INSERT INTO auth.permissions(code,description) VALUES('provider.public_profile.manage','Manage own consented public professional presentation') ON CONFLICT(code) DO NOTHING`,
    );
    await q.query(
      `INSERT INTO auth.role_permissions(role,permission_id) SELECT r,permission_id FROM auth.permissions CROSS JOIN unnest(ARRAY['doctor','pharmacist']) r WHERE code='provider.public_profile.manage' ON CONFLICT DO NOTHING`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    const [state] = (await q.query(
      `SELECT (SELECT count(*) FROM auth.provider_registration_channels)+(SELECT count(*) FROM user_profiles.provider_public_profiles)+(SELECT count(*) FROM user_profiles.provider_public_profile_revisions)+(SELECT count(*) FROM user_profiles.provider_claims WHERE dimension IN ('education','experience','language','practice_center'))+(SELECT count(*) FROM user_profiles.provider_documents WHERE dimension IN ('education','experience','language','practice_center'))+(SELECT count(*) FROM user_profiles.provider_catalog WHERE kind='practice_center') AS n`,
    )) as Array<{ n: string }>;
    if (Number(state.n) > 0)
      throw new Error(
        'PANEL_REGISTRATION_OR_PUBLIC_HISTORY_REQUIRES_EXPLICIT_ROLLBACK_RECONCILIATION',
      );
    const dimensions =
      "'identity','credential','qualification','specialty','subspecialty','declared_area','practice_location'";
    await q.query(`CREATE OR REPLACE FUNCTION user_profiles.provider_claim_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.claim_id<>OLD.claim_id OR NEW.user_id<>OLD.user_id OR NEW.application_id<>OLD.application_id OR NEW.revision<>OLD.revision
        OR NEW.dimension<>OLD.dimension OR NEW.catalog_entry_id IS DISTINCT FROM OLD.catalog_entry_id OR NEW.catalog_version IS DISTINCT FROM OLD.catalog_version
        OR NEW.value_encrypted<>OLD.value_encrypted OR NEW.document_ids<>OLD.document_ids THEN RAISE EXCEPTION 'CLAIM_EVIDENCE_IMMUTABLE'; END IF;
      IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'CLAIM_VERSION_REQUIRED'; END IF;
      IF NOT user_profiles.provider_has_permission('provider.review.approve') OR NEW.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        OR NEW.reviewed_by IS DISTINCT FROM NULLIF(current_setting('app.user_id',true),'')::uuid THEN RAISE EXCEPTION 'CLAIM_REVIEW_AUTHORITY_REQUIRED'; END IF;
      IF NEW.dimension='practice_location' AND NEW.status='verified' THEN RAISE EXCEPTION 'LOCATION_PRIVATE_SELF_DECLARED_ONLY'; END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      'ALTER TABLE user_profiles.provider_claims DROP CONSTRAINT provider_claim_verified_evidence_required',
    );
    await q.query(
      `DROP TRIGGER provider_public_profile_boundary ON user_profiles.provider_public_profiles`,
    );
    await q.query(
      `DROP TRIGGER provider_public_history_immutable ON user_profiles.provider_public_profile_revisions`,
    );
    await q.query(
      `DROP FUNCTION user_profiles.provider_public_profile_boundary()`,
    );
    await q.query(`DROP TABLE user_profiles.provider_public_profile_revisions`);
    await q.query(`DROP TABLE user_profiles.provider_public_profiles`);
    await q.query(`DROP TABLE auth.provider_registration_channels`);
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN(SELECT permission_id FROM auth.permissions WHERE code='provider.public_profile.manage')`,
    );
    await q.query(
      `DELETE FROM auth.permissions WHERE code='provider.public_profile.manage'`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_claims DROP CONSTRAINT provider_claims_dimension_check`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_claims ADD CONSTRAINT provider_claims_dimension_check CHECK(dimension IN (${dimensions}))`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_documents DROP CONSTRAINT provider_documents_dimension_check`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_documents ADD CONSTRAINT provider_documents_dimension_check CHECK(dimension IN (${dimensions}))`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_catalog DROP CONSTRAINT provider_catalog_kind_check`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_catalog ADD CONSTRAINT provider_catalog_kind_check CHECK(kind IN ('specialty','subspecialty','qualification','declared_area'))`,
    );
  }
}
