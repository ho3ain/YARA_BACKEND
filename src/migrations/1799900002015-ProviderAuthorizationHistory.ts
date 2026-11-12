import { MigrationInterface, QueryRunner } from 'typeorm';

/** Additive, no service/catalog/authorization definitions or approval seeds. */
export class ProviderAuthorizationHistory1799900002015 implements MigrationInterface {
  name = 'ProviderAuthorizationHistory1799900002015';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE user_profiles.provider_authorization_revisions (
      revision_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      authorization_id uuid NOT NULL REFERENCES user_profiles.provider_service_authorizations(authorization_id),
      application_id uuid NOT NULL REFERENCES user_profiles.provider_applications(application_id),
      version int NOT NULL CHECK(version>0), snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
      changed_by uuid NOT NULL REFERENCES auth.users(user_id), reason varchar(1000) NOT NULL CHECK(length(trim(reason))>=3),
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(authorization_id,version)
    )`);
    await q.query(
      'ALTER TABLE user_profiles.provider_authorization_revisions ENABLE ROW LEVEL SECURITY',
    );
    await q.query(
      'ALTER TABLE user_profiles.provider_authorization_revisions FORCE ROW LEVEL SECURITY',
    );
    await q.query(
      `CREATE POLICY authorization_history_read ON user_profiles.provider_authorization_revisions FOR SELECT USING(user_profiles.provider_has_permission('provider.authorization.manage'))`,
    );
    await q.query(
      `CREATE POLICY authorization_history_insert ON user_profiles.provider_authorization_revisions FOR INSERT WITH CHECK(user_profiles.provider_has_permission('provider.authorization.manage') AND changed_by=NULLIF(current_setting('app.user_id',true),'')::uuid)`,
    );
    await q.query(
      `CREATE TRIGGER authorization_history_immutable BEFORE UPDATE OR DELETE ON user_profiles.provider_authorization_revisions FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_immutable_evidence()`,
    );
    await q.query(`CREATE FUNCTION user_profiles.provider_authorization_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP='UPDATE' THEN
        IF NEW.authorization_id<>OLD.authorization_id OR NEW.application_id<>OLD.application_id OR NEW.user_id<>OLD.user_id OR NEW.service_type_id<>OLD.service_type_id THEN RAISE EXCEPTION 'AUTHORIZATION_IDENTITY_IMMUTABLE'; END IF;
        IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'AUTHORIZATION_VERSION_REQUIRED'; END IF;
      ELSIF NEW.version<>1 THEN RAISE EXCEPTION 'AUTHORIZATION_VERSION_REQUIRED'; END IF;
      IF NOT user_profiles.provider_has_permission('provider.authorization.manage') OR NEW.approved_by IS DISTINCT FROM NULLIF(current_setting('app.user_id',true),'')::uuid OR NEW.user_id=NEW.approved_by THEN RAISE EXCEPTION 'AUTHORIZATION_AUTHORITY_REQUIRED'; END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `CREATE TRIGGER provider_authorization_boundary BEFORE INSERT OR UPDATE ON user_profiles.provider_service_authorizations FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_authorization_boundary()`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      'DROP TRIGGER provider_authorization_boundary ON user_profiles.provider_service_authorizations',
    );
    await q.query(
      'DROP FUNCTION user_profiles.provider_authorization_boundary()',
    );
    await q.query('DROP TABLE user_profiles.provider_authorization_revisions');
  }
}
