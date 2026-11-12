import { UserRole } from '../../../modules/auth/enums/user-role.enum';
import { AudienceFact } from '../enums/audience-fact.enum';

/**
 * The audience rule language.
 *
 * A rule is a tree of `AND` / `OR` / `NOT` nodes over fact predicates, and the
 * tree is what gets stored (jsonb) — never a SQL string, never a rule authored as
 * free text. `NOT` only ever wraps one child, because a negated group is written
 * as `NOT(AND(...))` and stays readable in the admin panel.
 *
 * `MAX_RULE_DEPTH` and `MAX_GROUP_SIZE` bound what one request can ask the
 * database to do: an unbounded tree over EXISTS subqueries is how a content tool
 * turns into an outage.
 */
export const MAX_RULE_DEPTH = 6;
export const MAX_GROUP_SIZE = 12;
export const MAX_PREDICATES = 24;

/**
 * Facts whose evaluation costs the database a join or an EXISTS subquery. The
 * complexity budget counts these more heavily than a predicate on the user row,
 * because the cost is not the comparison, it is the subquery in front of it.
 */
export const JOINING_FACTS: readonly AudienceFact[] = [
  AudienceFact.MEDICATION,
  AudienceFact.CONDITION,
  AudienceFact.SYMPTOM,
  AudienceFact.ADHERENCE,
  AudienceFact.TREATMENT_STAGE,
  AudienceFact.REFILL_REQUEST,
  AudienceFact.CAREGIVER_STATUS,
  AudienceFact.CONTENT_ENGAGED,
  AudienceFact.JOURNEY_ENROLLED,
  AudienceFact.PROFILE_COMPLETION,
];

/**
 * The query-complexity budget for one rule. Depth, group size and predicate count
 * bound the *shape*; this bounds the *work*, because two rules with the same
 * predicate count are not equally expensive when one of them joins ten tables.
 * A rule above the budget is refused at authoring time, which is the only moment
 * where the author can still simplify it.
 */
export const MAX_QUERY_COMPLEXITY = 100;

/**
 * Dimensions an admin will eventually want and this schema cannot answer yet.
 *
 * They are listed rather than silently absent, and from one place: the validator
 * quotes this when a rule uses one, and the admin taxonomy endpoint serves it so
 * a rule builder can grey an option out with the real reason. Nothing here is a
 * placeholder for a half-built feature — the row or column genuinely does not
 * exist, so any implementation would be a fake.
 */
export const AUDIENCE_FACTS_NOT_SUPPORTED: Readonly<Record<string, string>> = {
  CITY: 'no city or address column exists on the patient profile',
  DOCTOR_SPECIALTY: 'no doctor profile table exists in this schema',
  PHARMACY_TYPE: 'pharmacy rows carry no type column',
  HEALTH_GOAL:
    'no per-patient goal rows exist; the topic taxonomy is editorial-only',
};

export function ruleQueryComplexity(metrics: {
  predicates: number;
  joining_facts: number;
  max_depth: number;
}): number {
  return (
    metrics.predicates * 3 +
    metrics.joining_facts * 4 +
    Math.max(0, metrics.max_depth - 1) * 2
  );
}

export type TreatmentStageCode =
  'INITIATION' | 'MAINTENANCE' | 'TAPERING' | 'NONE';

/** Values accepted for `GENDER`, normalised the way the profile stores them. */
export const AUDIENCE_GENDER_VALUES = [
  'male',
  'female',
  'other',
  'prefer_not_to_say',
] as const;

/**
 * Mirrors `RefillRequestStatus` in `entities/medication/refill-request.entity.ts`
 * (a string union there, so there is nothing to import at runtime). Kept to
 * exactly those four values: a status the table never stores would silently
 * match nobody.
 */
export const REFILL_REQUEST_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'FULFILLED',
] as const;

export type AudienceRuleNode =
  AudienceRuleGroup | AudienceRuleNot | AudienceRulePredicate;

export interface AudienceRuleGroup {
  op: 'AND' | 'OR';
  children: AudienceRuleNode[];
}

export interface AudienceRuleNot {
  op: 'NOT';
  child: AudienceRuleNode;
}

export interface AudienceRulePredicate {
  fact: AudienceFact;
  /** Payload is validated per fact; see `validateRuleNode`. */
  value: AudienceFactValue;
}

export type AudienceRuleNodeBase =
  AudienceRuleGroup | AudienceRuleNot | AudienceRulePredicate;

export type AudienceFactValue =
  | { roles: UserRole[] }
  | { gte?: number; lte?: number }
  | { values: string[] }
  | { value: string }
  | { value: boolean }
  | { ids: string[]; within_days?: number }
  | { ids: string[]; mode?: 'ANY' | 'ALL' }
  | { window_days: number; gte?: number; lte?: number }
  | { stages: TreatmentStageCode[] }
  | { state: 'HAS_ACTIVE' | 'NONE' }
  | { within_days: number; statuses?: string[] }
  | { topic_ids?: string[]; article_ids?: string[] }
  | { journey_ids: string[]; status?: 'ACTIVE' | 'COMPLETED' | 'ANY' }
  | { kinds: string[]; within_days: number };

/** The per-user picture a rule is evaluated against. */
export interface AudienceSubject {
  user: {
    id: string;
    role: UserRole;
    status: string;
    last_login: Date | null;
    preferred_language: string | null;
  };
  patient: {
    id: string;
    date_of_birth: Date | null;
    gender: string | null;
    completion_percentage: number;
  } | null;
  medications: {
    active_ids: string[];
    condition_ids: string[];
    has_any_active: boolean;
  };
  symptoms: {
    /** Symptom ids seen in the reader's logs inside the requested window. */
    recent_ids: string[];
  };
  adherence: {
    window_days: number;
    taken: number;
    total: number;
    /** Null when there is nothing to measure — never guessed as 100%. */
    rate: number | null;
  };
  treatment: {
    has_active_plan: boolean;
    started_days_ago: number | null;
    ending_in_days: number | null;
    derived_stage: TreatmentStageCode;
  };
  caregiver: { active_count: number };
  refill: { recent_count: number };
  content: {
    saved_topic_ids: string[];
    less_like_article_ids: string[];
    less_like_topic_ids: string[];
    engaged_kinds: string[];
    enrolled_journey_ids: string[];
    /** Present when the rule is evaluated for one specific article. */
    article_id: string | null;
  };
}
