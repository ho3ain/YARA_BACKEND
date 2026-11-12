import { MigrationInterface, QueryRunner } from 'typeorm';

/** Defense in depth: runtime SQL cannot promote self-declarations or mint an
 * unsupported service grant. No data or product/clinical definitions seeded. */
export class ProviderAuthorityBoundaries1799900002016 implements MigrationInterface {
  name = 'ProviderAuthorityBoundaries1799900002016';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE FUNCTION user_profiles.provider_claim_insert_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.status<>'submitted' OR NEW.provenance<>'self_declared' OR NEW.reviewed_by IS NOT NULL OR NEW.valid_from IS NOT NULL OR NEW.expires_at IS NOT NULL OR NEW.version<>0 THEN RAISE EXCEPTION 'CLAIM_MUST_START_AS_SUBMITTED_EVIDENCE'; END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `CREATE TRIGGER provider_claim_insert_boundary BEFORE INSERT ON user_profiles.provider_claims FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_claim_insert_boundary()`,
    );
    await q.query(`CREATE FUNCTION user_profiles.provider_approval_boundary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.approved_revision IS DISTINCT FROM OLD.approved_revision OR (NEW.state='APPROVED' AND OLD.state<>'APPROVED') THEN
        IF NOT user_profiles.provider_has_permission('provider.review.approve') OR NEW.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid THEN RAISE EXCEPTION 'FINAL_REVIEW_AUTHORITY_REQUIRED'; END IF;
      END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `CREATE TRIGGER provider_approval_boundary BEFORE UPDATE ON user_profiles.provider_applications FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_approval_boundary()`,
    );
    await q.query(`CREATE FUNCTION user_profiles.provider_grant_evidence_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE approved int; BEGIN
      IF NEW.status<>'authorized' THEN RETURN NEW; END IF;
      IF TG_OP='UPDATE' AND OLD.status='revoked' THEN RAISE EXCEPTION 'REVOKED_AUTHORIZATION_REQUIRES_NEW_REVIEW'; END IF;
      IF NOT user_profiles.provider_is_eligible(NEW.user_id,NULL) THEN RAISE EXCEPTION 'CURRENT_PROVIDER_AUTHORITY_REQUIRED'; END IF;
      SELECT approved_revision INTO approved FROM user_profiles.provider_applications WHERE application_id=NEW.application_id AND user_id=NEW.user_id;
      IF NEW.expires_at<=now() OR NOT EXISTS(SELECT 1 FROM user_profiles.provider_service_requirements r JOIN service_case.service_types st ON st.service_type_id=r.service_type_id JOIN user_profiles.provider_applications a ON a.application_id=NEW.application_id WHERE r.service_type_id=NEW.service_type_id AND r.version=NEW.requirement_version AND r.status='active' AND r.provider_type=a.provider_type AND st.active AND st.approval_status='product_approved') THEN RAISE EXCEPTION 'CURRENT_SERVICE_REQUIREMENT_REQUIRED'; END IF;
      IF (SELECT count(*) FROM user_profiles.provider_claims c WHERE c.claim_id=ANY(NEW.claim_ids) AND c.user_id=NEW.user_id AND c.revision=approved AND c.status='verified' AND c.valid_from<=now() AND (c.expires_at IS NULL OR c.expires_at>=NEW.expires_at))<>cardinality(NEW.claim_ids)
        OR NOT EXISTS(SELECT 1 FROM user_profiles.provider_claims WHERE claim_id=ANY(NEW.claim_ids) AND dimension='identity')
        OR NOT EXISTS(SELECT 1 FROM user_profiles.provider_claims WHERE claim_id=ANY(NEW.claim_ids) AND dimension='credential') THEN RAISE EXCEPTION 'CURRENT_LINKED_EVIDENCE_REQUIRED'; END IF;
      IF EXISTS(SELECT 1 FROM user_profiles.provider_service_requirements r CROSS JOIN unnest(r.required_entry_ids) eid WHERE r.service_type_id=NEW.service_type_id AND NOT EXISTS(SELECT 1 FROM user_profiles.provider_claims c JOIN user_profiles.provider_catalog cat ON cat.entry_id=c.catalog_entry_id WHERE c.claim_id=ANY(NEW.claim_ids) AND c.catalog_entry_id=eid AND cat.status='active' AND cat.version=c.catalog_version)) THEN RAISE EXCEPTION 'CURRENT_REQUIRED_QUALIFICATION_REQUIRED'; END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `CREATE TRIGGER provider_grant_evidence_boundary BEFORE INSERT OR UPDATE ON user_profiles.provider_service_authorizations FOR EACH ROW EXECUTE FUNCTION user_profiles.provider_grant_evidence_boundary()`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    for (const [name, table] of [
      ['provider_grant_evidence_boundary', 'provider_service_authorizations'],
      ['provider_approval_boundary', 'provider_applications'],
      ['provider_claim_insert_boundary', 'provider_claims'],
    ]) {
      await q.query(`DROP TRIGGER ${name} ON user_profiles.${table}`);
      await q.query(`DROP FUNCTION user_profiles.${name}()`);
    }
  }
}
