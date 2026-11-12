import { MigrationInterface, QueryRunner } from 'typeorm';

/** Transaction-scoped reader/writer serialization for canonical provider
 * authority without weakening RLS policies. Uses PostgreSQL shared/exclusive
 * advisory locks paired with BEFORE triggers on authority-bearing tables. */
export class ProviderAuthorityLockSerialization1799900002021 implements MigrationInterface {
  name = 'ProviderAuthorityLockSerialization1799900002021';

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE FUNCTION user_profiles.provider_authority_lock_key(provider uuid)
       RETURNS bigint LANGUAGE sql IMMUTABLE STRICT AS $$
         SELECT hashtextextended('yara:provider-authority:' || provider::text, 0)
       $$`,
    );
    await q.query(
      `CREATE FUNCTION user_profiles.provider_service_req_lock_key(service uuid)
       RETURNS bigint LANGUAGE sql IMMUTABLE STRICT AS $$
         SELECT hashtextextended('yara:provider-service-req:' || service::text, 0)
       $$`,
    );
    await q.query(
      `CREATE FUNCTION user_profiles.provider_authority_write_lock()
       RETURNS trigger LANGUAGE plpgsql AS $$
       DECLARE target uuid;
       BEGIN
         target := COALESCE(NEW.user_id, OLD.user_id);
         IF target IS NOT NULL THEN
           PERFORM pg_advisory_xact_lock(user_profiles.provider_authority_lock_key(target));
         END IF;
         RETURN COALESCE(NEW, OLD);
       END $$`,
    );
    await q.query(
      `CREATE FUNCTION auth.provider_user_authority_write_lock()
       RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF (TG_OP = 'INSERT' AND NEW.role IN ('doctor', 'pharmacist'))
            OR (TG_OP = 'UPDATE' AND (NEW.role IN ('doctor', 'pharmacist') OR OLD.role IN ('doctor', 'pharmacist')) AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.role IS DISTINCT FROM OLD.role))
            OR (TG_OP = 'DELETE' AND OLD.role IN ('doctor', 'pharmacist')) THEN
           PERFORM pg_advisory_xact_lock(user_profiles.provider_authority_lock_key(COALESCE(NEW.user_id, OLD.user_id)));
         END IF;
         RETURN COALESCE(NEW, OLD);
       END $$`,
    );
    await q.query(
      `CREATE FUNCTION user_profiles.provider_service_req_write_lock()
       RETURNS trigger LANGUAGE plpgsql AS $$
       DECLARE sid uuid;
       BEGIN
         sid := COALESCE(NEW.service_type_id, OLD.service_type_id);
         IF sid IS NOT NULL THEN
           PERFORM pg_advisory_xact_lock(user_profiles.provider_service_req_lock_key(sid));
         END IF;
         RETURN COALESCE(NEW, OLD);
       END $$`,
    );

    for (const table of [
      'provider_applications',
      'provider_claims',
      'provider_service_authorizations',
    ]) {
      await q.query(
        `CREATE TRIGGER provider_authority_write_lock
         BEFORE INSERT OR UPDATE OR DELETE ON user_profiles.${table}
         FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_authority_write_lock()`,
      );
    }
    await q.query(
      `CREATE TRIGGER provider_user_authority_write_lock
       BEFORE INSERT OR UPDATE OR DELETE ON auth.users
       FOR EACH ROW EXECUTE FUNCTION auth.provider_user_authority_write_lock()`,
    );
    await q.query(
      `CREATE TRIGGER provider_service_req_write_lock
       BEFORE INSERT OR UPDATE OR DELETE ON user_profiles.provider_service_requirements
       FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_service_req_write_lock()`,
    );
    await q.query(
      `CREATE TRIGGER provider_service_type_write_lock
       BEFORE INSERT OR UPDATE OR DELETE ON service_case.service_types
       FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_service_req_write_lock()`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(
      'DROP TRIGGER provider_service_type_write_lock ON service_case.service_types',
    );
    await q.query(
      'DROP TRIGGER provider_service_req_write_lock ON user_profiles.provider_service_requirements',
    );
    await q.query(
      'DROP TRIGGER provider_user_authority_write_lock ON auth.users',
    );
    for (const table of [
      'provider_service_authorizations',
      'provider_claims',
      'provider_applications',
    ]) {
      await q.query(
        `DROP TRIGGER provider_authority_write_lock ON user_profiles.${table}`,
      );
    }
    await q.query(
      'DROP FUNCTION user_profiles.provider_service_req_write_lock()',
    );
    await q.query('DROP FUNCTION auth.provider_user_authority_write_lock()');
    await q.query(
      'DROP FUNCTION user_profiles.provider_authority_write_lock()',
    );
    await q.query(
      'DROP FUNCTION user_profiles.provider_service_req_lock_key(uuid)',
    );
    await q.query(
      'DROP FUNCTION user_profiles.provider_authority_lock_key(uuid)',
    );
  }
}
