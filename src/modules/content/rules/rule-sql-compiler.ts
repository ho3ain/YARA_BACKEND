import { AudienceFact } from '../enums/audience-fact.enum';
import { CURRENT_POLICY_VERSION } from '../../consents/consent.policy';
import { activeCaregiverConnectionsSql } from './active-caregiver-connections.sql';
import { PATIENT_COMPLETION_RULES } from '../../userProfile/profile-completion/profile-completion.rules';
import type {
  AudienceRulePredicate,
  AudienceRuleNode,
} from './audience-rule.types';

/**
 * Compiles a rule tree into parameterised SQL predicates over the reader base
 * query, so that an audience *estimate* is a `COUNT(*)` on the real database
 * rather than a walk over every account.
 *
 * Why it mirrors `rule-evaluator.ts` fact by fact: an estimate that disagrees
 * with what a reader actually sees is worse than no estimate — an editor would
 * publish to a group they were told was 4 000 people and reach 40. Each fact
 * therefore has exactly two implementations, side by side in this folder, and
 * `audience-facts.foundation.spec.ts` pins both against the same fixtures.
 *
 * Every value goes through a bind parameter; the only interpolated text is the
 * completion expression generated from `PATIENT_COMPLETION_RULES` (column names
 * from code, never from a request). Nothing here accepts a caller-supplied
 * fragment, and no SQL is built in a controller.
 */

export interface CompiledRule {
  sql: string;
  params: Record<string, unknown>;
  /** Extra joins the base query has to carry for this rule. */
  joins: string[];
  facts: AudienceFact[];
}

export interface CompileContext {
  /** Bind-parameter namespace, so several rules can share one query. */
  prefix?: string;
  /** Set when the rule is evaluated for one article (slot conditions). */
  article_id?: string | null;
}

const USER_ALIAS = 'u';
const PATIENT_ALIAS = 'p';

const PATIENT_JOIN = `LEFT JOIN "user_profiles"."patients" ${PATIENT_ALIAS} ON ${PATIENT_ALIAS}."user_id" = ${USER_ALIAS}."user_id"`;

/** Weighted completeness, generated from the same rule list the API returns. */
export function completionSqlExpression(): string {
  const total =
    PATIENT_COMPLETION_RULES.reduce((sum, rule) => sum + rule.weight, 0) || 1;
  const parts = PATIENT_COMPLETION_RULES.map(
    (rule) =>
      `CASE WHEN ${PATIENT_ALIAS}."${rule.field}" IS NOT NULL AND ${PATIENT_ALIAS}."${rule.field}"::text <> '' THEN ${rule.weight} ELSE 0 END`,
  );
  return `ROUND(((${parts.join(' + ')}))::numeric * 100 / ${total})`;
}

class Emitter {
  private readonly params: Record<string, unknown> = {};
  private readonly joins = new Set<string>();
  private readonly facts: AudienceFact[] = [];
  private counter = 0;

  constructor(private readonly ctx: CompileContext) {}

  bind(value: unknown): string {
    this.counter += 1;
    const key = `${this.ctx.prefix ?? 'aud'}_${this.counter}`;
    this.params[key] = value;
    return `:${key}`;
  }

  bindList(values: readonly unknown[]): string {
    return values.map((value) => this.bind(value)).join(', ');
  }

  requirePatient(): void {
    this.joins.add(PATIENT_JOIN);
  }

  join(sql: string): void {
    this.joins.add(sql);
  }

  record(fact: AudienceFact): void {
    this.facts.push(fact);
  }

  snapshot(sql: string): CompiledRule {
    return {
      sql,
      params: this.params,
      joins: [...this.joins],
      facts: this.facts,
    };
  }
}

function exists(sub: string): string {
  return `EXISTS (${sub})`;
}

function compilePredicate(
  predicate: AudienceRulePredicate,
  emit: Emitter,
  ctx: CompileContext,
): string | null {
  const value = predicate.value as Record<string, unknown>;

  switch (predicate.fact) {
    case AudienceFact.ROLE: {
      const roles = (value.roles ?? []) as string[];
      return `LOWER(${USER_ALIAS}."role") IN (${emit.bindList(roles)})`;
    }

    case AudienceFact.ACCOUNT_STATUS:
      return `LOWER(${USER_ALIAS}."status") = ${emit.bind(String(value.value))}`;

    case AudienceFact.AGE: {
      emit.requirePatient();
      const expr = `EXTRACT(YEAR FROM AGE(CURRENT_DATE, ${PATIENT_ALIAS}."date_of_birth"))`;
      const parts: string[] = [`${expr} IS NOT NULL`];
      if (typeof value.gte === 'number')
        parts.push(`${expr} >= ${emit.bind(value.gte)}`);
      if (typeof value.lte === 'number')
        parts.push(`${expr} <= ${emit.bind(value.lte)}`);
      return `(${parts.join(' AND ')})`;
    }

    case AudienceFact.GENDER: {
      emit.requirePatient();
      const values = (value.values ?? []) as string[];
      return `LOWER(TRIM(COALESCE(${PATIENT_ALIAS}."gender", ''))) IN (${emit.bindList(values)})`;
    }

    case AudienceFact.CONDITION: {
      emit.requirePatient();
      const ids = (value.ids ?? []) as string[];
      return exists(
        `SELECT 1 FROM "medication"."patient_medications" pm_c
          WHERE pm_c."patient_id" = ${PATIENT_ALIAS}."patient_id"
            AND pm_c."is_active" = TRUE
            AND pm_c."condition_id" IN (${emit.bindList(ids)})`,
      );
    }

    case AudienceFact.MEDICATION: {
      emit.requirePatient();
      const ids = (value.ids ?? []) as string[];
      const list = emit.bindList(ids);
      if ((value.mode ?? 'ANY') === 'ALL') {
        return `(SELECT COUNT(DISTINCT pm_m."medication_id") FROM "medication"."patient_medications" pm_m
            WHERE pm_m."patient_id" = ${PATIENT_ALIAS}."patient_id"
              AND pm_m."is_active" = TRUE
              AND pm_m."medication_id" IN (${list})) = ${emit.bind(ids.length)}`;
      }
      return exists(
        `SELECT 1 FROM "medication"."patient_medications" pm_m
          WHERE pm_m."patient_id" = ${PATIENT_ALIAS}."patient_id"
            AND pm_m."is_active" = TRUE
            AND pm_m."medication_id" IN (${list})`,
      );
    }

    case AudienceFact.SYMPTOM: {
      emit.requirePatient();
      const ids = (value.ids ?? []) as string[];
      const within = Number(value.within_days ?? 90);
      return exists(
        `SELECT 1 FROM "symptom"."symptom_log_items" sli
          JOIN "symptom"."symptom_logs" sl ON sl."log_id" = sli."log_id"
          WHERE sl."patient_id" = ${PATIENT_ALIAS}."patient_id"
            AND sli."symptom_id" IN (${emit.bindList(ids)})
            AND sl."logged_at" >= NOW() - make_interval(days => ${emit.bind(within)})`,
      );
    }

    case AudienceFact.ADHERENCE: {
      emit.requirePatient();
      const windowDays = Number(value.window_days);
      const rate = `(
          SELECT (COUNT(*) FILTER (WHERE ma."status" = 'taken'))::numeric
                 / NULLIF(COUNT(*) FILTER (WHERE ma."status" IN ('taken','missed','late','skipped')), 0)
            FROM "medication"."medication_adherence" ma
            JOIN "medication"."patient_medications" pm_a
              ON pm_a."patient_medication_id" = ma."patient_medication_id"
           WHERE pm_a."patient_id" = ${PATIENT_ALIAS}."patient_id"
             AND ma."expected_at" >= NOW() - make_interval(days => ${emit.bind(windowDays)})
        )`;
      const parts: string[] = [`${rate} IS NOT NULL`];
      if (typeof value.gte === 'number')
        parts.push(`${rate} >= ${emit.bind(value.gte)}`);
      if (typeof value.lte === 'number')
        parts.push(`${rate} <= ${emit.bind(value.lte)}`);
      return `(${parts.join(' AND ')})`;
    }

    case AudienceFact.TREATMENT_STAGE: {
      emit.requirePatient();
      const stages = ((value.stages ?? []) as string[]).map((stage) =>
        stage.toUpperCase(),
      );
      // The active-plan filter is shared by every branch, and the branches carry
      // the same precedence the evaluator applies (tapering wins over
      // initiation), so the estimate and the reader cannot disagree.
      const plansOverlapping = `SELECT 1 FROM "medication"."medication_plans" mp
          JOIN "medication"."patient_medications" pm_p
            ON pm_p."patient_medication_id" = mp."patient_medication_id"
         WHERE pm_p."patient_id" = ${PATIENT_ALIAS}."patient_id"
           AND pm_p."is_active" = TRUE
           AND mp."start_date" <= CURRENT_DATE
           AND (mp."end_date" IS NULL OR mp."end_date" >= CURRENT_DATE)`;
      const plans = (extra: string) => `EXISTS (${plansOverlapping}${extra})`;
      const notEndingSoon = ` AND (mp."end_date" IS NULL OR mp."end_date" > CURRENT_DATE + INTERVAL '14 days')`;
      const startedRecently = ` AND mp."start_date" >= CURRENT_DATE - INTERVAL '14 days'`;
      const clauses: string[] = [];
      if (stages.includes('TAPERING')) {
        clauses.push(
          plans(
            ` AND mp."end_date" IS NOT NULL AND mp."end_date" <= CURRENT_DATE + INTERVAL '14 days'`,
          ),
        );
      }
      if (stages.includes('INITIATION')) {
        clauses.push(plans(`${startedRecently}${notEndingSoon}`));
      }
      if (stages.includes('MAINTENANCE')) {
        clauses.push(
          plans(
            ` AND mp."start_date" < CURRENT_DATE - INTERVAL '14 days'` +
              notEndingSoon,
          ),
        );
      }
      if (stages.includes('NONE')) {
        clauses.push(`NOT ${plans('')}`);
      }
      return clauses.length ? `(${clauses.join(' OR ')})` : 'FALSE';
    }

    case AudienceFact.HAS_ACTIVE_MEDICATION: {
      emit.requirePatient();
      const sub = exists(
        `SELECT 1 FROM "medication"."patient_medications" pm_h
          WHERE pm_h."patient_id" = ${PATIENT_ALIAS}."patient_id" AND pm_h."is_active" = TRUE`,
      );
      return value.value === true ? sub : `NOT ${sub}`;
    }

    case AudienceFact.HAS_ACTIVE_TREATMENT: {
      emit.requirePatient();
      const sub = exists(
        `SELECT 1 FROM "medication"."medication_plans" mp_t
          JOIN "medication"."patient_medications" pm_t
            ON pm_t."patient_medication_id" = mp_t."patient_medication_id"
         WHERE pm_t."patient_id" = ${PATIENT_ALIAS}."patient_id"
           AND mp_t."start_date" <= CURRENT_DATE
           AND (mp_t."end_date" IS NULL OR mp_t."end_date" >= CURRENT_DATE)`,
      );
      return value.value === true ? sub : `NOT ${sub}`;
    }

    case AudienceFact.CAREGIVER_STATUS: {
      emit.requirePatient();
      const sub = exists(
        activeCaregiverConnectionsSql(
          `${PATIENT_ALIAS}."patient_id"`,
          'NOW()',
          emit.bind(CURRENT_POLICY_VERSION),
        ),
      );
      return value.state === 'HAS_ACTIVE' ? sub : `NOT ${sub}`;
    }

    case AudienceFact.PROFILE_COMPLETION: {
      emit.requirePatient();
      // `COALESCE(..., 0)` is what makes this match the evaluator: a reader with
      // no patient profile scores 0% rather than being silently included.
      const expr = `COALESCE(${completionSqlExpression()}, 0)`;
      const parts: string[] = [];
      if (typeof value.gte === 'number')
        parts.push(`${expr} >= ${emit.bind(value.gte)}`);
      if (typeof value.lte === 'number')
        parts.push(`${expr} <= ${emit.bind(value.lte)}`);
      return parts.length ? `(${parts.join(' AND ')})` : 'FALSE';
    }

    case AudienceFact.LAST_ACTIVITY: {
      const within = value.gte as number | undefined;
      const stale = value.lte as number | undefined;
      const parts: string[] = [];
      if (typeof within === 'number') {
        parts.push(
          `${USER_ALIAS}."last_login" >= NOW() - make_interval(days => ${emit.bind(within)})`,
        );
      }
      if (typeof stale === 'number') {
        parts.push(
          `(${USER_ALIAS}."last_login" IS NULL OR ${USER_ALIAS}."last_login" < NOW() - make_interval(days => ${emit.bind(stale)}))`,
        );
      }
      return parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
    }

    case AudienceFact.REFILL_REQUEST: {
      emit.requirePatient();
      const statuses = (value.statuses ?? []) as string[];
      const within = Number(value.within_days);
      return exists(
        `SELECT 1 FROM "pharmacy"."refill_requests" rr
         WHERE rr."patient_id" = ${PATIENT_ALIAS}."patient_id"
           AND rr."created_at" >= NOW() - make_interval(days => ${emit.bind(within)})
           AND rr."status" IN (${emit.bindList(statuses)})`,
      );
    }

    case AudienceFact.CONTENT_ENGAGED: {
      const kinds = (value.kinds ?? []) as string[];
      const within = Number(value.within_days);
      return exists(
        `SELECT 1 FROM "content"."content_interaction" ci
         WHERE ci."user_id" = ${USER_ALIAS}."user_id"
           AND ci."kind" IN (${emit.bindList(kinds)})
           AND ci."occurred_at" >= NOW() - make_interval(days => ${emit.bind(within)})`,
      );
    }

    case AudienceFact.CONTENT_SAVED_TOPIC: {
      const ids = (value.topic_ids ?? value.ids ?? []) as string[];
      // A reader "likes topic T" because they saved an article whose topic is T —
      // the same derivation `ContentAudienceSubjectService` does, so the estimate
      // and the per-reader check cannot drift apart.
      return exists(
        `SELECT 1 FROM "content"."content_user_preference" cup
          JOIN "content"."content_article_topic" cat ON cat."article_id" = cup."target_id"
         WHERE cup."user_id" = ${USER_ALIAS}."user_id"
           AND cup."kind" = 'SAVED'
           AND cup."target_type" = 'ARTICLE'
           AND cat."topic_id" IN (${emit.bindList(ids)})`,
      );
    }

    case AudienceFact.CONTENT_LESS_LIKE: {
      const topics = (value.topic_ids ?? []) as string[];
      const articles = (value.article_ids ?? []) as string[];
      const parts: string[] = [];
      if (articles.length) {
        parts.push(
          `(cup2."target_type" = 'ARTICLE' AND cup2."target_id" = ${emit.bind(ctx.article_id ?? articles[0])})`,
        );
      }
      if (topics.length) {
        parts.push(
          `(cup2."target_type" = 'TOPIC' AND cup2."target_id" IN (${emit.bindList(topics)}))`,
        );
      }
      if (!parts.length) return 'FALSE';
      return exists(
        `SELECT 1 FROM "content"."content_user_preference" cup2
         WHERE cup2."user_id" = ${USER_ALIAS}."user_id" AND cup2."kind" = 'LESS_LIKE' AND (${parts.join(' OR ')})`,
      );
    }

    case AudienceFact.JOURNEY_ENROLLED: {
      const ids = (value.journey_ids ?? value.ids ?? []) as string[];
      return exists(
        `SELECT 1 FROM "content"."content_journey_enrollment" je
         WHERE je."user_id" = ${USER_ALIAS}."user_id"
           AND je."journey_id" IN (${emit.bindList(ids)})`,
      );
    }

    default:
      // Unknown facts are rejected by the validator long before this point;
      // returning FALSE keeps a bypass from ever being permissive.
      return 'FALSE';
  }
}

function walk(
  node: AudienceRuleNode,
  emit: Emitter,
  ctx: CompileContext,
): string | null {
  if ('op' in node) {
    if (node.op === 'NOT') {
      const child = walk(node.child, emit, ctx);
      return child ? `NOT (${child})` : null;
    }
    const children = node.children
      .map((child) => walk(child, emit, ctx))
      .filter((sql): sql is string => Boolean(sql));
    if (!children.length) return null;
    return `(${children.join(node.op === 'AND' ? ' AND ' : ' OR ')})`;
  }

  emit.record(node.fact);
  return compilePredicate(node, emit, ctx);
}

export function compileRuleToSql(
  node: AudienceRuleNode,
  context: CompileContext = {},
): CompiledRule {
  const emit = new Emitter(context);
  const sql = walk(node, emit, context);
  if (!sql) {
    return { sql: 'FALSE', params: {}, joins: [], facts: [] };
  }
  const compiled = emit.snapshot(sql);
  // A rule that never touches a patient column must not be slowed down by the
  // join, so the join is added only when a fact asked for it.
  return compiled;
}

/** The base query an audience estimate runs over, as a documented string. */
export const AUDIENCE_BASE_ALIAS = { user: USER_ALIAS, patient: PATIENT_ALIAS };

/**
 * The join an audience query has to carry whenever a rule reads patient columns.
 *
 * `joins` is emitted as raw SQL so the fragments stay readable in the generated
 * statement, but a QueryBuilder caller cannot splice a raw fragment into its FROM —
 * it needs the table, alias and condition separately. Exporting them from the same
 * place that builds the fragment is what keeps the alias contract in one file: a
 * rule like `{fact:'AGE'}` compiles to SQL that mentions `p`, and a caller that
 * forgets the join gets `missing FROM-clause entry for table "p"` from PostgreSQL.
 */
export const AUDIENCE_PATIENT_JOIN = {
  // A QueryBuilder can only join an entity or a subquery, never a bare schema
  // table name, so the fragment is handed over in the subquery form. The columns
  // the rule reads (date of birth, the completion fields, gender) all come from
  // that one table, which is why `SELECT *` is enough and nothing else is needed.
  subquery: `SELECT * FROM "user_profiles"."patients"`,
  alias: PATIENT_ALIAS,
  condition: `${PATIENT_ALIAS}."user_id" = ${USER_ALIAS}."user_id"`,
} as const;

/** True when a compiled rule reads through the patient profile and needs the join. */
export function needsPatientJoin(
  compiled: Pick<CompiledRule, 'joins'>,
): boolean {
  return compiled.joins.length > 0;
}
