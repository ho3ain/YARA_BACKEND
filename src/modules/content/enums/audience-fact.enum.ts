/**
 * The facts an audience rule may read.
 *
 * This list is the boundary of what is *knowable* in the current schema: every
 * member maps to a column or an aggregate that already exists, and the audit in
 * `ARCHITECTURE.md` records what was left out and why (city, doctor specialty,
 * pharmacy type, patient-side health goals). A fact with no real source is
 * refused by the validator rather than quietly matching nobody.
 */
export enum AudienceFact {
  ROLE = 'ROLE',
  AGE = 'AGE',
  GENDER = 'GENDER',
  ACCOUNT_STATUS = 'ACCOUNT_STATUS',
  CONDITION = 'CONDITION',
  MEDICATION = 'MEDICATION',
  SYMPTOM = 'SYMPTOM',
  ADHERENCE = 'ADHERENCE',
  TREATMENT_STAGE = 'TREATMENT_STAGE',
  HAS_ACTIVE_MEDICATION = 'HAS_ACTIVE_MEDICATION',
  HAS_ACTIVE_TREATMENT = 'HAS_ACTIVE_TREATMENT',
  CAREGIVER_STATUS = 'CAREGIVER_STATUS',
  PROFILE_COMPLETION = 'PROFILE_COMPLETION',
  LAST_ACTIVITY = 'LAST_ACTIVITY',
  REFILL_REQUEST = 'REFILL_REQUEST',
  CONTENT_SAVED_TOPIC = 'CONTENT_SAVED_TOPIC',
  CONTENT_LESS_LIKE = 'CONTENT_LESS_LIKE',
  CONTENT_ENGAGED = 'CONTENT_ENGAGED',
  JOURNEY_ENROLLED = 'JOURNEY_ENROLLED',
}

/** Facts whose value is an array of ids pointing at a real row. */
export const ID_VALUED_FACTS: readonly AudienceFact[] = [
  AudienceFact.CONDITION,
  AudienceFact.MEDICATION,
  AudienceFact.SYMPTOM,
  AudienceFact.CONTENT_SAVED_TOPIC,
  AudienceFact.CONTENT_LESS_LIKE,
  AudienceFact.JOURNEY_ENROLLED,
];

/** Facts that only make sense when evaluated for one specific user. */
export const PER_USER_ONLY_FACTS: readonly AudienceFact[] = [
  AudienceFact.CONTENT_SAVED_TOPIC,
  AudienceFact.CONTENT_LESS_LIKE,
];
