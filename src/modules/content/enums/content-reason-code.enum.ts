/**
 * Why this article, as a code.
 *
 * The backend decides and emits the code; the Persian sentence is the app's
 * job, so no UI copy lives in the server and the same code can be rendered
 * differently in a push notification and in a feed card.
 */
export enum ContentReasonCode {
  MEDICATION_RELEVANT = 'MEDICATION_RELEVANT',
  CONDITION_RELEVANT = 'CONDITION_RELEVANT',
  SYMPTOM_RELEVANT = 'SYMPTOM_RELEVANT',
  TREATMENT_STAGE_RELEVANT = 'TREATMENT_STAGE_RELEVANT',
  HEALTH_GOAL_RELEVANT = 'HEALTH_GOAL_RELEVANT',
  ADHERENCE_SUPPORT = 'ADHERENCE_SUPPORT',
  BEHAVIOR_RELEVANT = 'BEHAVIOR_RELEVANT',
  JOURNEY_RELEVANT = 'JOURNEY_RELEVANT',
  CAREGIVER_RELEVANT = 'CAREGIVER_RELEVANT',
  PROFILE_COMPLETION = 'PROFILE_COMPLETION',
  EDITORIAL = 'EDITORIAL',
  DISCOVERY = 'DISCOVERY',
  CAMPAIGN_RELEVANT = 'CAMPAIGN_RELEVANT',
}

/** Ranking order for the primary reason: the first component that contributes wins. */
export const CONTENT_REASON_PRIORITY: readonly ContentReasonCode[] = [
  ContentReasonCode.MEDICATION_RELEVANT,
  ContentReasonCode.CONDITION_RELEVANT,
  ContentReasonCode.SYMPTOM_RELEVANT,
  ContentReasonCode.TREATMENT_STAGE_RELEVANT,
  ContentReasonCode.HEALTH_GOAL_RELEVANT,
  ContentReasonCode.ADHERENCE_SUPPORT,
  ContentReasonCode.PROFILE_COMPLETION,
  ContentReasonCode.CAREGIVER_RELEVANT,
  ContentReasonCode.BEHAVIOR_RELEVANT,
  ContentReasonCode.JOURNEY_RELEVANT,
  ContentReasonCode.EDITORIAL,
  ContentReasonCode.DISCOVERY,
];
