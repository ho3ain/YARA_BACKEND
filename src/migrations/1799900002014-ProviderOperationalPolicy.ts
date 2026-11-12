import { MigrationInterface, QueryRunner } from 'typeorm';

/** Operational policy recording and claim mutation guards; NO policy, clinical
 * catalog, expiry defaults, verified legacy claims or people are seeded. */
export class ProviderOperationalPolicy1799900002014 implements MigrationInterface {
  name = 'ProviderOperationalPolicy1799900002014';
  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE user_profiles.provider_claims DROP CONSTRAINT provider_claims_status_check, ADD CONSTRAINT provider_claims_status_check CHECK(status IN ('submitted','under_review','verified','rejected','expired','revoked','self_declared','suspended'))`,
    );
    await q.query(`CREATE POLICY provider_policy_record ON user_profiles.provider_governance_policies FOR INSERT WITH CHECK(
      user_profiles.provider_has_permission('provider.review.approve') AND approved_by=NULLIF(current_setting('app.user_id',true),'')::uuid AND status='approved')`);
    await q.query(
      `CREATE TRIGGER provider_policy_immutable BEFORE UPDATE OR DELETE ON user_profiles.provider_governance_policies FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_immutable_evidence()`,
    );
    await q.query(`CREATE FUNCTION user_profiles.provider_claim_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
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
      `CREATE TRIGGER provider_claim_boundary BEFORE UPDATE ON user_profiles.provider_claims FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_claim_boundary()`,
    );
    // Preserve the canonical reusable function, removing the legacy APPROVED
    // flag as a second independent authority. Current approved claims remain
    // mandatory and no historical flags are promoted to verified claims.
    const [row] = (await q.query(
      `SELECT pg_get_functiondef('user_profiles.provider_is_eligible(uuid,uuid)'::regprocedure) AS definition`,
    )) as Array<{ definition: string }>;
    await q.query(
      row.definition.replace(" AND d.verification_status='APPROVED'", ''),
    );
  }
  async down(q: QueryRunner): Promise<void> {
    // Deliberately fail rather than delete or reinterpret new status data.
    await q.query(
      `ALTER TABLE user_profiles.provider_claims DROP CONSTRAINT provider_claims_status_check, ADD CONSTRAINT provider_claims_status_check CHECK(status IN ('submitted','under_review','verified','rejected','expired','revoked'))`,
    );
    const [row] = (await q.query(
      `SELECT pg_get_functiondef('user_profiles.provider_is_eligible(uuid,uuid)'::regprocedure) AS definition`,
    )) as Array<{ definition: string }>;
    await q.query(
      row.definition.replace(
        'd WHERE d.user_id=provider)',
        "d WHERE d.user_id=provider AND d.verification_status='APPROVED')",
      ),
    );
    await q.query(
      'DROP TRIGGER provider_claim_boundary ON user_profiles.provider_claims',
    );
    await q.query('DROP FUNCTION user_profiles.provider_claim_boundary()');
    await q.query(
      'DROP TRIGGER provider_policy_immutable ON user_profiles.provider_governance_policies',
    );
    await q.query(
      'DROP POLICY provider_policy_record ON user_profiles.provider_governance_policies',
    );
  }
}
