/**
 * The content fact describes active, consented relationships, not permission to
 * access any clinical resource. Both audience estimation and request-time
 * evaluation use this same predicate. Only trusted code-provided SQL fragments
 * are accepted here; patient, clock and policy values are bound by callers.
 */
export function activeCaregiverConnectionsSql(
  patientIdExpression: string,
  nowExpression: string,
  policyVersionExpression: string,
): string {
  return `SELECT connection."acceptor_account_id"
    FROM "public"."connections" connection
    JOIN "user_profiles"."patients" subject
      ON subject."patient_id" = connection."target_person_id"
    JOIN "user_profiles"."caregivers" caregiver
      ON caregiver."caregiver_id" = connection."acceptor_person_id"
      AND caregiver."user_id" = connection."acceptor_account_id"
    JOIN "user_profiles"."relationship_consents" consent
      ON consent."relationship_id" = connection."id"
      AND consent."subject_user_id" = subject."user_id"
      AND consent."actor_user_id" = connection."acceptor_account_id"
      AND consent."status" = 'granted'
      AND consent."policy_version" = ${policyVersionExpression}
    WHERE connection."connection_type" = 'caregiver'
      AND connection."requester_person_id" = ${patientIdExpression}
      AND connection."target_person_id" = ${patientIdExpression}
      AND connection."status" = 'active' AND connection."revoked_at" IS NULL
      AND (connection."expires_at" IS NULL OR connection."expires_at" > ${nowExpression})`;
}
