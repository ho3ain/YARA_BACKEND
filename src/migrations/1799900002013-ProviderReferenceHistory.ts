import { MigrationInterface, QueryRunner } from 'typeorm';

/** Immutable reference snapshots. No catalog definitions or approvals seeded. */
export class ProviderReferenceHistory1799900002013 implements MigrationInterface {
  name = 'ProviderReferenceHistory1799900002013';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE user_profiles.provider_reference_revisions (
      revision_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      reference_kind varchar(20) NOT NULL CHECK(reference_kind IN ('catalog','requirement')),
      reference_id uuid NOT NULL, version int NOT NULL CHECK(version>0),
      snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
      changed_by uuid NOT NULL REFERENCES auth.users(user_id),
      reason varchar(1000) NOT NULL CHECK(length(trim(reason))>=3),
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(reference_kind,reference_id,version)
    )`);
    await q.query(
      `ALTER TABLE user_profiles.provider_reference_revisions ENABLE ROW LEVEL SECURITY`,
    );
    await q.query(
      `ALTER TABLE user_profiles.provider_reference_revisions FORCE ROW LEVEL SECURITY`,
    );
    await q.query(
      `CREATE POLICY reference_history_read ON user_profiles.provider_reference_revisions FOR SELECT USING(user_profiles.provider_has_permission('provider.catalog.manage'))`,
    );
    await q.query(
      `CREATE POLICY reference_history_insert ON user_profiles.provider_reference_revisions FOR INSERT WITH CHECK(user_profiles.provider_has_permission('provider.catalog.manage') AND changed_by=NULLIF(current_setting('app.user_id',true),'')::uuid)`,
    );
    await q.query(
      `CREATE TRIGGER reference_history_immutable BEFORE UPDATE OR DELETE ON user_profiles.provider_reference_revisions FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_immutable_evidence()`,
    );
    await q.query(`CREATE FUNCTION user_profiles.provider_reference_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'REFERENCE_VERSION_REQUIRED'; END IF;
        IF TG_TABLE_NAME='provider_catalog' THEN
          IF NEW.entry_id<>OLD.entry_id OR NEW.key<>OLD.key OR NEW.kind<>OLD.kind OR NEW.provider_type<>OLD.provider_type THEN RAISE EXCEPTION 'CATALOG_IDENTITY_IMMUTABLE'; END IF;
        ELSE
          IF NEW.requirement_id<>OLD.requirement_id OR NEW.service_type_id<>OLD.service_type_id OR NEW.provider_type<>OLD.provider_type THEN RAISE EXCEPTION 'SERVICE_REQUIREMENT_IDENTITY_IMMUTABLE'; END IF;
        END IF;
        RETURN NEW;
      END $$`);
    for (const table of ['provider_catalog', 'provider_service_requirements'])
      await q.query(
        `CREATE TRIGGER provider_reference_boundary BEFORE UPDATE ON user_profiles.${table} FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_reference_boundary()`,
      );
  }
  async down(q: QueryRunner): Promise<void> {
    for (const table of ['provider_catalog', 'provider_service_requirements'])
      await q.query(
        `DROP TRIGGER provider_reference_boundary ON user_profiles.${table}`,
      );
    await q.query(`DROP FUNCTION user_profiles.provider_reference_boundary()`);
    await q.query(`DROP TABLE user_profiles.provider_reference_revisions`);
  }
}
