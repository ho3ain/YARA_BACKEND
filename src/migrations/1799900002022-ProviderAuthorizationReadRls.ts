import { MigrationInterface, QueryRunner } from 'typeorm';

/** Allow staff holding provider.authorization.manage (without blanket review.read)
 * to inspect eligibility/claims/grants under non-owner RLS when managing service
 * authorizations; private documents and draft submissions remain excluded. */
export class ProviderAuthorizationReadRls1799900002022 implements MigrationInterface {
  name = 'ProviderAuthorizationReadRls1799900002022';

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE POLICY provider_auth_app_read ON user_profiles.provider_applications FOR SELECT USING(user_profiles.provider_has_permission('provider.authorization.manage'))`,
    );
    await q.query(
      `CREATE POLICY provider_auth_claims_read ON user_profiles.provider_claims FOR SELECT USING(user_profiles.provider_has_permission('provider.authorization.manage'))`,
    );
    await q.query(
      `CREATE POLICY provider_auth_grant_read ON user_profiles.provider_service_authorizations FOR SELECT USING(user_profiles.provider_has_permission('provider.authorization.manage'))`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(
      'DROP POLICY provider_auth_grant_read ON user_profiles.provider_service_authorizations',
    );
    await q.query(
      'DROP POLICY provider_auth_claims_read ON user_profiles.provider_claims',
    );
    await q.query(
      'DROP POLICY provider_auth_app_read ON user_profiles.provider_applications',
    );
  }
}
