import { MigrationInterface, QueryRunner } from 'typeorm';

/** Fix proven nonowner HTTP message-write failure without a service-context
 * bypass. Adds only UPDATE for the currently assigned active pharmacist;
 * a trigger limits the column set, transition and current scoped consent.
 * No new identity, catalog, legal wording or policy approval is seeded. */
export class CaseProviderMutationRls1799900002011 implements MigrationInterface {
  name = 'CaseProviderMutationRls1799900002011';
  async up(q: QueryRunner): Promise<void> {
    const actor = `NULLIF(current_setting('app.user_id',true),'')::uuid`;
    const assigned = `assigned_provider_user_id=${actor} AND EXISTS(SELECT 1 FROM auth.users u WHERE u.user_id=${actor} AND u.status='active' AND u.role='pharmacist')`;
    await q.query(
      `CREATE POLICY service_cases_provider_update ON service_case.service_cases FOR UPDATE USING(${assigned}) WITH CHECK(${assigned})`,
    );
    await q.query(`CREATE FUNCTION service_case.provider_mutation_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE actor uuid := NULLIF(current_setting('app.user_id',true),'')::uuid; grants int; grant_ids uuid[];
    BEGIN
      IF actor IS NULL OR actor IS DISTINCT FROM OLD.assigned_provider_user_id THEN RETURN NEW; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','version','updated_at','first_response_at','first_response_due_at','final_answer_due_at','patient_reply_due_at','sla_warning_at','follow_up_count','chat_started_at','chat_expires_at','resolved_at','final_answer_message_id','referral_id','last_provider_response_at','response_cycle_due_at'])
         IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','updated_at','first_response_at','first_response_due_at','final_answer_due_at','patient_reply_due_at','sla_warning_at','follow_up_count','chat_started_at','chat_expires_at','resolved_at','final_answer_message_id','referral_id','last_provider_response_at','response_cycle_due_at']) THEN
        RAISE EXCEPTION 'PROVIDER_CANNOT_CHANGE_CASE_AUTHORITY';
      END IF;
      IF OLD.status NOT IN ('accepted','in_consultation','awaiting_patient') OR
        (NEW.status<>OLD.status AND NEW.status NOT IN ('in_consultation','awaiting_patient','answered','referred')) THEN
        RAISE EXCEPTION 'PROVIDER_CASE_TRANSITION_DENIED';
      END IF;
      IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.user_id=actor AND u.role='pharmacist' AND u.status='active') THEN RAISE EXCEPTION 'ACTIVE_PROVIDER_ACCOUNT_REQUIRED'; END IF;
      IF (SELECT count(*) FROM service_case.service_policies sp WHERE sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true AND (sp.effective_from IS NULL OR sp.effective_from<=clock_timestamp()))<>1 THEN
        RAISE EXCEPTION 'CONSENT_POLICY_MISSING_OR_AMBIGUOUS';
      END IF;
      SELECT count(*),array_agg(consent_id) INTO grants,grant_ids FROM (
        SELECT cc.consent_id FROM service_case.case_consents cc
        JOIN service_case.service_policies sp ON sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true
          AND (sp.effective_from IS NULL OR sp.effective_from<=now())
          AND cc.policy_version=sp.config->>'policy_version'
        WHERE cc.case_id=OLD.case_id AND cc.patient_user_id=OLD.patient_user_id
          AND cc.status='granted' AND cc.revoked_at IS NULL AND cc.granted_at<=now() AND cc.expires_at>now()
          AND cc.approved_purpose_version=cc.policy_version
          AND cc.consent_text_version=sp.config->'approved_purposes'->cc.purpose->>'text_version'
          AND sp.config->'clinical_operation_scopes'->>'messages'=ANY(cc.scopes)
          AND (sp.config->'approved_purposes'->cc.purpose->'scopes') ? (sp.config->'clinical_operation_scopes'->>'messages')
          AND NOT EXISTS(SELECT 1 FROM unnest(cc.scopes) scope WHERE scope ~* 'health.?record' OR NOT (sp.config->'approved_purposes'->cc.purpose->'scopes') ? scope)
        FOR SHARE OF cc,sp
      ) live;
      IF grants<>1 THEN RAISE EXCEPTION 'CURRENT_CASE_SCOPED_CONSENT_REQUIRED'; END IF;
      -- Transaction-start now() is stale after a row-lock wait. Revalidate
      -- wall-clock expiry after the locks above have been acquired.
      IF NOT EXISTS(SELECT 1 FROM service_case.case_consents cc
        WHERE cc.consent_id=ANY(grant_ids)
          AND cc.status='granted' AND cc.revoked_at IS NULL
          AND cc.granted_at<=clock_timestamp() AND cc.expires_at>clock_timestamp()
          AND cc.policy_version=(SELECT sp.config->>'policy_version' FROM service_case.service_policies sp WHERE sp.domain=OLD.domain AND sp.key='consent' AND sp.active=true AND (sp.effective_from IS NULL OR sp.effective_from<=clock_timestamp()))) THEN
        RAISE EXCEPTION 'CURRENT_CASE_SCOPED_CONSENT_REQUIRED';
      END IF;
      RETURN NEW;
    END $$`);
    await q.query(
      `CREATE TRIGGER provider_mutation_boundary BEFORE UPDATE ON service_case.service_cases FOR EACH ROW EXECUTE FUNCTION service_case.provider_mutation_boundary()`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP TRIGGER provider_mutation_boundary ON service_case.service_cases`,
    );
    await q.query(`DROP FUNCTION service_case.provider_mutation_boundary()`);
    await q.query(
      `DROP POLICY service_cases_provider_update ON service_case.service_cases`,
    );
  }
}
