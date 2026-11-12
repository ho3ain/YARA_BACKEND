import { MigrationInterface, QueryRunner } from 'typeorm';

/** Canonical auth extension for super-admin-created, narrowly scoped review
 * roles. No new User identities, base roles, clinical rules or users seeded. */
export class ProviderDelegationAndActivity1799900002017 implements MigrationInterface {
  name = 'ProviderDelegationAndActivity1799900002017';
  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE FUNCTION auth.is_current_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM auth.users WHERE user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND role='super_admin' AND status='active') $$`,
    );
    await q.query(`CREATE TABLE auth.delegated_roles (
      role_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), title varchar(100) NOT NULL CHECK(length(trim(title))>=2),
      scope varchar(30) NOT NULL DEFAULT 'provider' CHECK(scope='provider'), active boolean NOT NULL DEFAULT true,
      version int NOT NULL DEFAULT 1 CHECK(version>0), changed_by uuid NOT NULL REFERENCES auth.users(user_id),
      reason varchar(1000) NOT NULL CHECK(length(trim(reason))>=3), updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await q.query(
      'CREATE UNIQUE INDEX delegated_role_title_unique ON auth.delegated_roles(lower(trim(title)))',
    );
    await q.query(`CREATE TABLE auth.delegated_role_permissions (
      role_id uuid NOT NULL REFERENCES auth.delegated_roles(role_id), permission_id uuid NOT NULL REFERENCES auth.permissions(permission_id),
      PRIMARY KEY(role_id,permission_id)
    )`);
    await q.query(`CREATE TABLE auth.delegated_role_memberships (
      role_id uuid NOT NULL REFERENCES auth.delegated_roles(role_id), user_id uuid NOT NULL REFERENCES auth.users(user_id),
      active boolean NOT NULL, version int NOT NULL DEFAULT 1 CHECK(version>0), changed_by uuid NOT NULL REFERENCES auth.users(user_id),
      reason varchar(1000) NOT NULL CHECK(length(trim(reason))>=3), PRIMARY KEY(role_id,user_id)
    )`);
    await q.query(`CREATE TABLE auth.delegated_role_revisions (
      revision_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), role_id uuid NOT NULL REFERENCES auth.delegated_roles(role_id),
      subject_id uuid REFERENCES auth.users(user_id), version int NOT NULL CHECK(version>0), snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
      changed_by uuid NOT NULL REFERENCES auth.users(user_id), reason varchar(1000) NOT NULL CHECK(length(trim(reason))>=3), created_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const table of [
      'delegated_roles',
      'delegated_role_permissions',
      'delegated_role_memberships',
      'delegated_role_revisions',
    ]) {
      await q.query(`ALTER TABLE auth.${table} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE auth.${table} FORCE ROW LEVEL SECURITY`);
      const read =
        table === 'delegated_role_memberships'
          ? "user_id=NULLIF(current_setting('app.user_id',true),'')::uuid OR auth.is_current_super_admin()"
          : table === 'delegated_role_revisions'
            ? 'auth.is_current_super_admin()'
            : "EXISTS(SELECT 1 FROM auth.users WHERE user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND status='active' AND role IN ('admin','support','super_admin'))";
      await q.query(
        `CREATE POLICY delegated_read ON auth.${table} FOR SELECT USING(${read})`,
      );
      await q.query(
        `CREATE POLICY delegated_write ON auth.${table} FOR ALL USING(auth.is_current_super_admin()) WITH CHECK(auth.is_current_super_admin())`,
      );
    }
    await q.query(
      `CREATE TRIGGER delegated_history_immutable BEFORE UPDATE OR DELETE ON auth.delegated_role_revisions FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_immutable_evidence()`,
    );
    await q.query(`CREATE FUNCTION auth.delegated_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NOT auth.is_current_super_admin() THEN RAISE EXCEPTION 'CURRENT_SUPER_ADMIN_REQUIRED'; END IF;
      IF TG_TABLE_NAME='delegated_role_permissions' THEN
        IF NOT EXISTS(SELECT 1 FROM auth.permissions WHERE permission_id=NEW.permission_id AND code IN ('provider.review.read','provider.review.work','provider.review.approve','provider.document.read','provider.catalog.manage','provider.authorization.manage','provider.activity.manage')) THEN RAISE EXCEPTION 'DELEGATION_PERMISSION_OUT_OF_SCOPE'; END IF;
      ELSE
        IF NEW.changed_by IS DISTINCT FROM NULLIF(current_setting('app.user_id',true),'')::uuid THEN RAISE EXCEPTION 'DELEGATION_ACTOR_REQUIRED'; END IF;
        IF TG_OP='UPDATE' AND (NEW.role_id<>OLD.role_id OR NEW.version<>OLD.version+1) THEN RAISE EXCEPTION 'DELEGATION_VERSION_REQUIRED'; END IF;
        IF TG_TABLE_NAME='delegated_role_memberships' THEN
          IF TG_OP='UPDATE' AND NEW.user_id<>OLD.user_id THEN RAISE EXCEPTION 'DELEGATION_SUBJECT_IMMUTABLE'; END IF;
          IF NEW.active AND NOT EXISTS(SELECT 1 FROM auth.users WHERE user_id=NEW.user_id AND status='active' AND role IN ('admin','support')) THEN RAISE EXCEPTION 'EXISTING_ACTIVE_STAFF_REQUIRED'; END IF;
        END IF;
      END IF;
      RETURN NEW;
    END $$`);
    for (const table of [
      'delegated_roles',
      'delegated_role_permissions',
      'delegated_role_memberships',
      'delegated_role_revisions',
    ])
      await q.query(
        `CREATE TRIGGER delegated_boundary BEFORE INSERT OR UPDATE ON auth.${table} FOR EACH ROW EXECUTE FUNCTION auth.delegated_boundary()`,
      );
    await q.query(`CREATE FUNCTION auth.delegated_permission_codes(subject uuid) RETURNS TABLE(code varchar) LANGUAGE sql STABLE AS $$
      SELECT DISTINCT p.code FROM auth.users u JOIN auth.delegated_role_memberships m ON m.user_id=u.user_id
       JOIN auth.delegated_roles r ON r.role_id=m.role_id JOIN auth.delegated_role_permissions rp ON rp.role_id=r.role_id JOIN auth.permissions p ON p.permission_id=rp.permission_id
      WHERE u.user_id=subject AND subject=NULLIF(current_setting('app.user_id',true),'')::uuid AND u.status='active' AND u.role IN ('admin','support') AND m.active AND r.active
    $$`);
    await q.query(`CREATE OR REPLACE FUNCTION user_profiles.provider_has_permission(code text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS(SELECT 1 FROM auth.users u JOIN auth.role_permissions rp ON rp.role=u.role JOIN auth.permissions p ON p.permission_id=rp.permission_id
       WHERE u.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND u.status='active' AND p.code=$1)
       OR EXISTS(SELECT 1 FROM auth.delegated_permission_codes(NULLIF(current_setting('app.user_id',true),'')::uuid) d WHERE d.code=$1)
    $$`);
    await q.query(
      `INSERT INTO auth.permissions(code,description) VALUES('provider.activity.manage','Suspend professional activity without disabling account') ON CONFLICT(code) DO NOTHING`,
    );
    await q.query(
      `DELETE FROM auth.role_permissions WHERE role='admin' AND permission_id IN (SELECT permission_id FROM auth.permissions WHERE code LIKE 'provider.%')`,
    );
    await q.query(
      `INSERT INTO auth.role_permissions(role,permission_id) SELECT r,p.permission_id FROM auth.permissions p CROSS JOIN unnest(ARRAY['admin','super_admin']) r WHERE p.code='provider.activity.manage' ON CONFLICT DO NOTHING`,
    );
    await q.query(
      `CREATE POLICY provider_activity_read ON user_profiles.provider_applications FOR SELECT USING(user_profiles.provider_has_permission('provider.activity.manage'))`,
    );
    await q.query(
      `CREATE POLICY provider_activity_write ON user_profiles.provider_applications FOR UPDATE USING(user_profiles.provider_has_permission('provider.activity.manage')) WITH CHECK(user_profiles.provider_has_permission('provider.activity.manage'))`,
    );
    await q.query(`CREATE FUNCTION user_profiles.provider_activity_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.eligibility_status<>OLD.eligibility_status AND (NOT user_profiles.provider_has_permission('provider.activity.manage') OR NEW.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid) THEN RAISE EXCEPTION 'PROFESSIONAL_ACTIVITY_AUTHORITY_REQUIRED'; END IF;
      IF NOT user_profiles.provider_has_permission('provider.review.work') AND user_profiles.provider_has_permission('provider.activity.manage') THEN
        IF (to_jsonb(NEW)-ARRAY['version','updated_at','eligibility_status']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['version','updated_at','eligibility_status']) THEN RAISE EXCEPTION 'ACTIVITY_PERMISSION_IS_NOT_REVIEW_AUTHORITY'; END IF;
      END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `CREATE TRIGGER provider_activity_boundary BEFORE UPDATE ON user_profiles.provider_applications FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_activity_boundary()`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    // Do not erase a human delegation history as a side effect of downgrade.
    const [count] = (await q.query(
      'SELECT count(*)::int n FROM auth.delegated_role_revisions',
    )) as Array<{ n: number }>;
    if (count.n)
      throw new Error(
        'DELEGATION_HISTORY_REQUIRES_EXPLICIT_ROLLBACK_RECONCILIATION',
      );
    await q.query(
      'DROP TRIGGER provider_activity_boundary ON user_profiles.provider_applications',
    );
    await q.query('DROP FUNCTION user_profiles.provider_activity_boundary()');
    await q.query(
      'DROP POLICY provider_activity_read ON user_profiles.provider_applications',
    );
    await q.query(
      'DROP POLICY provider_activity_write ON user_profiles.provider_applications',
    );
    await q.query(
      `CREATE OR REPLACE FUNCTION user_profiles.provider_has_permission(code text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM auth.users u JOIN auth.role_permissions rp ON rp.role=u.role JOIN auth.permissions p ON p.permission_id=rp.permission_id WHERE u.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND u.status='active' AND p.code=$1) $$`,
    );
    await q.query('DROP FUNCTION auth.delegated_permission_codes(uuid)');
    for (const table of [
      'delegated_role_revisions',
      'delegated_role_memberships',
      'delegated_role_permissions',
      'delegated_roles',
    ])
      await q.query(`DROP TABLE auth.${table}`);
    await q.query('DROP FUNCTION auth.delegated_boundary()');
    await q.query('DROP FUNCTION auth.is_current_super_admin()');
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN(SELECT permission_id FROM auth.permissions WHERE code='provider.activity.manage')`,
    );
    await q.query(
      `DELETE FROM auth.permissions WHERE code='provider.activity.manage'`,
    );
    await q.query(
      `INSERT INTO auth.role_permissions(role,permission_id) SELECT 'admin',permission_id FROM auth.permissions WHERE code IN ('provider.review.read','provider.review.work','provider.document.read','provider.catalog.manage','provider.authorization.manage') ON CONFLICT DO NOTHING`,
    );
  }
}
