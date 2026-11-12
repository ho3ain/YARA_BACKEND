import { AudienceFact } from '../enums/audience-fact.enum';
import { PATIENT_COMPLETION_RULES } from '../../userProfile/profile-completion/profile-completion.rules';
import type {
  AudienceRulePredicate,
  AudienceRuleNode,
  AudienceSubject,
  TreatmentStageCode,
} from './audience-rule.types';

/**
 * Evaluates a rule tree against one reader.
 *
 * This is the reference implementation of the rule language: the SQL compiler in
 * `rule-sql-compiler.ts` produces the same answers over the same data, and the
 * pair is what makes audience estimates and per-user eligibility agree. Both
 * read the facts off this subject object, so nothing here touches a repository
 * and everything here is testable without a database.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `date` columns reach this code either as a `Date` or as an ISO `YYYY-MM-DD`
 * string, depending on the column type and the driver. Normalising in one place
 * is the difference between a rule that quietly stops matching and a `TypeError`
 * inside a predicate — which would surface as a 500 on the reader's feed.
 */
export function asDate(
  value: Date | string | number | null | undefined,
): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function daysBetween(from: Date | string | number, to: Date): number {
  const left = asDate(from);
  if (!left) return Number.NaN;
  return Math.floor((to.getTime() - left.getTime()) / DAY_MS);
}

/** Age in whole years, the same way `AGE()` does it in Postgres. */
export function ageFrom(
  dateOfBirth: Date | string | null,
  now: Date,
): number | null {
  const born = asDate(dateOfBirth);
  if (!born) return null;
  let age = now.getFullYear() - born.getFullYear();
  const monthDelta = now.getMonth() - born.getMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getDate() < born.getDate())) {
    age -= 1;
  }
  return age < 0 ? null : age;
}

/**
 * The one place treatment stage is derived, and it is derived from dates that
 * exist: a plan that started within two weeks is an initiation, a plan ending
 * within two weeks is tapering, otherwise an active plan is maintenance. The
 * schema has no stage column, so this is a documented projection for targeting,
 * not a clinical statement — and an account with no active plan gets `NONE`
 * rather than a guessed stage.
 */
export function deriveTreatmentStage(
  plans: Array<{
    start_date: Date | null;
    end_date: Date | null;
    is_active: boolean;
  }>,
  now: Date,
): {
  stage: TreatmentStageCode;
  started_days_ago: number | null;
  ending_in_days: number | null;
} {
  const active = plans.filter((plan) => plan.is_active);
  if (!active.length)
    return { stage: 'NONE', started_days_ago: null, ending_in_days: null };

  const starts = active
    .map((plan) => (plan.start_date ? daysBetween(plan.start_date, now) : null))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const ends = active
    .map((plan) => (plan.end_date ? daysBetween(now, plan.end_date) : null))
    .filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0);

  const started_days_ago = starts.length ? Math.min(...starts) : null;
  const ending_in_days = ends.length ? Math.min(...ends) : null;

  if (ending_in_days !== null && ending_in_days <= 14) {
    return { stage: 'TAPERING', started_days_ago, ending_in_days };
  }
  if (started_days_ago !== null && started_days_ago <= 14) {
    return { stage: 'INITIATION', started_days_ago, ending_in_days };
  }
  return { stage: 'MAINTENANCE', started_days_ago, ending_in_days };
}

/**
 * Recomputes the profile-completion percentage from the same rule table the
 * patient profile endpoint uses, so a targeting rule and the UI can never
 * disagree about what "60% complete" means.
 */
export function completionPercentage(
  patient: Record<string, unknown> | null,
): number {
  if (!patient) return 0;
  let total = 0;
  let achieved = 0;
  for (const rule of PATIENT_COMPLETION_RULES) {
    total += rule.weight;
    const value = patient[rule.field];
    if (value !== null && value !== undefined && value !== '')
      achieved += rule.weight;
  }
  return total === 0 ? 0 : Math.round((achieved / total) * 100);
}

function inRange(value: number | null, gte?: number, lte?: number): boolean {
  if (value === null || Number.isNaN(value)) return false;
  if (typeof gte === 'number' && value < gte) return false;
  if (typeof lte === 'number' && value > lte) return false;
  return true;
}

function evaluatePredicate(
  predicate: AudienceRulePredicate,
  subject: AudienceSubject,
  now: Date,
): boolean {
  const value = predicate.value as Record<string, unknown>;

  switch (predicate.fact) {
    case AudienceFact.ROLE: {
      const roles = (value.roles ?? []) as string[];
      return roles.includes(subject.user.role);
    }
    case AudienceFact.ACCOUNT_STATUS:
      return subject.user.status === String(value.value);
    case AudienceFact.AGE:
      return inRange(
        ageFrom(subject.patient?.date_of_birth ?? null, now),
        value.gte as number | undefined,
        value.lte as number | undefined,
      );
    case AudienceFact.GENDER: {
      const wanted = (value.values ?? []) as string[];
      const gender = (subject.patient?.gender ?? '').trim().toLowerCase();
      return gender !== '' && wanted.includes(gender);
    }
    case AudienceFact.CONDITION: {
      const ids = (value.ids ?? []) as string[];
      return ids.some((id) => subject.medications.condition_ids.includes(id));
    }
    case AudienceFact.MEDICATION: {
      const ids = (value.ids ?? []) as string[];
      if ((value.mode ?? 'ANY') === 'ALL') {
        return (
          ids.length > 0 &&
          ids.every((id) => subject.medications.active_ids.includes(id))
        );
      }
      return ids.some((id) => subject.medications.active_ids.includes(id));
    }
    case AudienceFact.SYMPTOM: {
      const ids = (value.ids ?? []) as string[];
      return ids.some((id) => subject.symptoms.recent_ids.includes(id));
    }
    case AudienceFact.ADHERENCE: {
      const rate = subject.adherence.rate;
      if (rate === null) return false;
      return inRange(
        rate,
        value.gte as number | undefined,
        value.lte as number | undefined,
      );
    }
    case AudienceFact.TREATMENT_STAGE: {
      const stages = (value.stages ?? []) as string[];
      return stages.includes(subject.treatment.derived_stage);
    }
    case AudienceFact.HAS_ACTIVE_MEDICATION:
      return subject.medications.has_any_active === Boolean(value.value);
    case AudienceFact.HAS_ACTIVE_TREATMENT:
      return subject.treatment.has_active_plan === Boolean(value.value);
    case AudienceFact.CAREGIVER_STATUS:
      return value.state === 'HAS_ACTIVE'
        ? subject.caregiver.active_count > 0
        : subject.caregiver.active_count === 0;
    case AudienceFact.PROFILE_COMPLETION:
      return inRange(
        subject.patient?.completion_percentage ?? 0,
        value.gte as number | undefined,
        value.lte as number | undefined,
      );
    case AudienceFact.LAST_ACTIVITY: {
      const last = subject.user.last_login;
      if (!last) return Boolean(value.stale_days);
      const days = daysBetween(last, now);
      if (typeof value.gte === 'number' && days > value.gte) return false;
      if (typeof value.lte === 'number' && days < value.lte) return false;
      return true;
    }
    case AudienceFact.REFILL_REQUEST:
      return subject.refill.recent_count > 0;
    case AudienceFact.CONTENT_SAVED_TOPIC: {
      const ids = (value.topic_ids ?? value.ids ?? []) as string[];
      return ids.some((id) => subject.content.saved_topic_ids.includes(id));
    }
    case AudienceFact.CONTENT_LESS_LIKE: {
      const topics = (value.topic_ids ?? []) as string[];
      const articles = (value.article_ids ?? []) as string[];
      const articleId = subject.content.article_id;
      if (articles.length && articleId && articles.includes(articleId))
        return true;
      return topics.some((id) =>
        subject.content.less_like_topic_ids.includes(id),
      );
    }
    case AudienceFact.CONTENT_ENGAGED: {
      const kinds = (value.kinds ?? []) as string[];
      return kinds.some((kind) => subject.content.engaged_kinds.includes(kind));
    }
    case AudienceFact.JOURNEY_ENROLLED: {
      const ids = (value.journey_ids ?? value.ids ?? []) as string[];
      return ids.some((id) =>
        subject.content.enrolled_journey_ids.includes(id),
      );
    }
    default:
      // An unknown fact must never evaluate as "matches": a silently permissive
      // rule would publish content to everyone.
      return false;
  }
}

export function evaluateRuleNode(
  node: AudienceRuleNode,
  subject: AudienceSubject,
  now: Date = new Date(),
): boolean {
  if ('op' in node) {
    if (node.op === 'NOT') return !evaluateRuleNode(node.child, subject, now);
    const results = node.children.map((child) =>
      evaluateRuleNode(child, subject, now),
    );
    return node.op === 'AND' ? results.every(Boolean) : results.some(Boolean);
  }
  return evaluatePredicate(node, subject, now);
}

export function evaluateRule(
  rule: AudienceRuleNode,
  subject: AudienceSubject,
  now?: Date,
): boolean {
  return evaluateRuleNode(rule, subject, now);
}
