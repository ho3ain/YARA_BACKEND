import { BadRequestException } from '@nestjs/common';

import { AudienceFact, ID_VALUED_FACTS } from '../enums/audience-fact.enum';
import { UserRole } from '../../../modules/auth/enums/user-role.enum';
import {
  AUDIENCE_FACTS_NOT_SUPPORTED,
  AUDIENCE_GENDER_VALUES,
  JOINING_FACTS,
  MAX_GROUP_SIZE,
  MAX_PREDICATES,
  MAX_QUERY_COMPLEXITY,
  MAX_RULE_DEPTH,
  ruleQueryComplexity,
  REFILL_REQUEST_STATUSES,
  type AudienceRulePredicate,
  type AudienceRuleNode,
} from './audience-rule.types';

/**
 * Structural validation of a rule tree, plus a hook for id existence.
 *
 * Two kinds of failure are separated on purpose:
 *  - `errors` — the tree is malformed, unsupported or too large. Never accepted.
 *  - `warnings` — the tree is legal but suspicious (an empty audience by
 *    construction, a fact that only makes sense with an article in scope).
 *
 * Facts that have no data source in this schema are rejected, not ignored: a
 * rule that quietly matches nobody because the column does not exist is worse
 * than an error that says so. The list lives next to this file in
 * `ARCHITECTURE.md`.
 */

/** Facts refused as targeting inputs, with the reason surfaced to the admin. */
export const UNSUPPORTED_FACTS: Partial<Record<AudienceFact, string>> = {
  [AudienceFact.CONTENT_SAVED_TOPIC]:
    'CONTENT_SAVED_TOPIC is only valid in a slot display condition, where one article is in scope',
  [AudienceFact.CONTENT_LESS_LIKE]:
    'CONTENT_LESS_LIKE is only valid in a slot display condition, where one article is in scope',
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TREATMENT_STAGES = [
  'INITIATION',
  'MAINTENANCE',
  'TAPERING',
  'NONE',
] as const;
type TreatmentStageCode = (typeof TREATMENT_STAGES)[number];
const CAREGIVER_STATES = ['HAS_ACTIVE', 'NONE'] as const;
const ADHERENCE_FACT = AudienceFact.ADHERENCE;

export interface RuleValidationResult {
  node: AudienceRuleNode;
  errors: string[];
  warnings: string[];
  /** Every id the tree references, grouped by the table it must exist in. */
  referenced_ids: Record<string, string[]>;
  facts_used: AudienceFact[];
  /** Size of the query this tree will become, against the budget in §6. */
  metrics: {
    predicates: number;
    groups: number;
    max_depth: number;
    joining_facts: number;
    complexity: number;
    budget: number;
  };
}

export interface ValidateRuleOptions {
  /** When true, facts that need a specific article are allowed. */
  allow_per_user_facts?: boolean;
  max_depth?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectIds(
  node: AudienceRuleNode,
  out: Record<string, string[]>,
): void {
  if ('op' in node) {
    if (node.op === 'NOT') collectIds(node.child, out);
    else node.children.forEach((child) => collectIds(child, out));
    return;
  }
  const value = node.value as Record<string, unknown>;
  const push = (table: string, ids: unknown) => {
    if (!Array.isArray(ids)) return;
    out[table] = [
      ...(out[table] ?? []),
      ...ids.filter((v): v is string => typeof v === 'string'),
    ];
  };
  switch (node.fact) {
    case AudienceFact.CONDITION:
      push('medical_conditions', value.ids);
      break;
    case AudienceFact.MEDICATION:
      push('medications', value.ids);
      break;
    case AudienceFact.SYMPTOM:
      push('symptoms', value.ids);
      break;
    case AudienceFact.JOURNEY_ENROLLED:
      push('content_journeys', value.journey_ids);
      break;
    case AudienceFact.CONTENT_SAVED_TOPIC:
      push('content_topics', value.topic_ids);
      break;
    case AudienceFact.CONTENT_LESS_LIKE:
      push('content_topics', value.topic_ids);
      push('content_articles', value.article_ids);
      break;
    default:
      break;
  }
}

function validatePredicate(
  fact: unknown,
  value: unknown,
  options: ValidateRuleOptions,
  errors: string[],
  warnings: string[],
): AudienceRulePredicate | null {
  if (typeof fact !== 'string' || !fact.trim()) {
    errors.push('every predicate needs a `fact`');
    return null;
  }
  const key = fact.trim().toUpperCase() as AudienceFact;

  if (!Object.values(AudienceFact).includes(key)) {
    // A rejected dimension has to say that it is a *missing dimension*, not that
    // the word is wrong: an editor who typed CITY is asking for something the
    // schema cannot answer, and "unknown fact" would send them to a spell-checker.
    const unavailable = AUDIENCE_FACTS_NOT_SUPPORTED[key];
    errors.push(
      unavailable
        ? `${key} is not available yet: ${unavailable}. See GET /content/admin/taxonomy/limits for what can be targeted today`
        : `unknown fact "${fact}" - it is not a dimension this audience engine can answer`,
    );
    return null;
  }
  if (UNSUPPORTED_FACTS[key]) {
    errors.push(`${key}: ${UNSUPPORTED_FACTS[key]}`);
    return null;
  }
  if (
    options.allow_per_user_facts !== true &&
    ID_VALUED_FACTS.includes(key) === false &&
    key === AudienceFact.CONTENT_ENGAGED
  ) {
    warnings.push(
      `${key} is estimated from content interactions and may be sparse for new accounts`,
    );
  }

  const payload = isRecord(value) ? value : {};

  const idsField = (name: string, required = true): string[] | undefined => {
    const raw = payload[name];
    if (!Array.isArray(raw) || raw.length === 0) {
      if (required)
        errors.push(`${key}: \`${name}\` must be a non-empty array of ids`);
      return undefined;
    }
    if (raw.length > 50) {
      errors.push(`${key}: \`${name}\` accepts at most 50 ids`);
      return undefined;
    }
    const bad = raw.filter(
      (v) => typeof v !== 'string' || !UUID_PATTERN.test(v),
    );
    if (bad.length) {
      errors.push(
        `${key}: ids must be existing row ids (uuid), not names — got ${JSON.stringify(bad.slice(0, 3))}`,
      );
      return undefined;
    }
    return raw as string[];
  };

  const numberField = (
    name: string,
    min: number,
    max: number,
    optional = false,
  ) => {
    const raw = payload[name];
    if (raw === undefined || raw === null) {
      if (optional) return undefined;
      errors.push(`${key}: \`${name}\` is required`);
      return undefined;
    }
    if (
      typeof raw !== 'number' ||
      !Number.isFinite(raw) ||
      raw < min ||
      raw > max
    ) {
      errors.push(
        `${key}: \`${name}\` must be a number between ${min} and ${max}`,
      );
      return undefined;
    }
    return raw;
  };

  switch (key) {
    case AudienceFact.ROLE: {
      const raw = payload.roles;
      const allowed = Object.values(UserRole) as string[];
      if (!Array.isArray(raw) || raw.length === 0) {
        errors.push('ROLE: `roles` must be a non-empty array');
        break;
      }
      const bad = raw.filter(
        (r) =>
          typeof r !== 'string' || !allowed.includes(r.trim().toLowerCase()),
      );
      if (bad.length)
        errors.push(`ROLE: unknown role(s) ${JSON.stringify(bad.slice(0, 3))}`);
      return {
        fact: key,
        value: {
          roles: raw.map((r: string) => r.trim().toLowerCase()) as UserRole[],
        },
      };
    }
    case AudienceFact.AGE: {
      const gte = numberField('gte', 0, 120, true);
      const lte = numberField('lte', 0, 120, true);
      if (gte === undefined && lte === undefined) {
        errors.push('AGE: at least one of `gte` / `lte` is required');
        break;
      }
      if (typeof gte === 'number' && typeof lte === 'number' && gte > lte) {
        errors.push('AGE: `gte` cannot exceed `lte`');
        break;
      }
      return { fact: key, value: { gte, lte } };
    }
    case AudienceFact.GENDER: {
      const raw = payload.values;
      if (!Array.isArray(raw) || raw.length === 0) {
        errors.push('GENDER: `values` must be a non-empty array');
        break;
      }
      const bad = raw.filter(
        (v) =>
          typeof v !== 'string' ||
          !(AUDIENCE_GENDER_VALUES as readonly string[]).includes(
            v.trim().toLowerCase(),
          ),
      );
      if (bad.length) {
        errors.push(
          `GENDER: only ${AUDIENCE_GENDER_VALUES.join(', ')} are stored in the patient profile`,
        );
      }
      return {
        fact: key,
        value: { values: raw.map((v: string) => v.trim().toLowerCase()) },
      };
    }
    case AudienceFact.ACCOUNT_STATUS: {
      const raw = payload.value;
      if (typeof raw !== 'string' || !raw.trim()) {
        errors.push('ACCOUNT_STATUS: `value` must be a non-empty string');
        break;
      }
      return { fact: key, value: { value: raw.trim().toLowerCase() } };
    }
    case AudienceFact.CONDITION:
      return idsField('ids')
        ? { fact: key, value: { ids: idsField('ids') as string[] } }
        : null;
    case AudienceFact.MEDICATION: {
      const ids = idsField('ids');
      if (!ids) return null;
      return {
        fact: key,
        value: { ids, mode: payload.mode === 'ALL' ? 'ALL' : 'ANY' },
      };
    }
    case AudienceFact.SYMPTOM: {
      const ids = idsField('ids');
      if (!ids) return null;
      const within = numberField('within_days', 1, 3650, true);
      return { fact: key, value: { ids, within_days: within ?? 90 } };
    }
    case ADHERENCE_FACT: {
      const window = numberField('window_days', 1, 365);
      const gte = numberField('gte', 0, 1, true);
      const lte = numberField('lte', 0, 1, true);
      if (window === undefined) return null;
      if (gte === undefined && lte === undefined) {
        errors.push('ADHERENCE: at least one of `gte` / `lte` is required');
        return null;
      }
      return { fact: key, value: { window_days: window, gte, lte } };
    }
    case AudienceFact.TREATMENT_STAGE: {
      const raw = payload.stages;
      if (!Array.isArray(raw) || raw.length === 0) {
        errors.push('TREATMENT_STAGE: `stages` must be a non-empty array');
        break;
      }
      // Resolved through the constant tuple so the normalised value carries the
      // stage vocabulary, not `string` — the evaluator and the SQL compiler both
      // switch on these literals.
      const codes = raw
        .filter((v): v is string => typeof v === 'string')
        .map((v) =>
          TREATMENT_STAGES.find((stage) => stage === v.trim().toUpperCase()),
        )
        .filter((stage): stage is TreatmentStageCode => stage !== undefined);
      if (codes.length !== raw.length) {
        errors.push(
          `TREATMENT_STAGE: unknown stage(s) ${JSON.stringify(raw.filter((v) => typeof v !== 'string' || !codes.includes(String(v).trim().toUpperCase() as TreatmentStageCode)).slice(0, 3))}`,
        );
      }
      if (!codes.length)
        errors.push('TREATMENT_STAGE: no usable stage in `stages`');
      return { fact: key, value: { stages: [...new Set(codes)] } };
    }
    case AudienceFact.HAS_ACTIVE_MEDICATION:
    case AudienceFact.HAS_ACTIVE_TREATMENT: {
      if (typeof payload.value !== 'boolean') {
        errors.push(`${key}: \`value\` must be true or false`);
        break;
      }
      return { fact: key, value: { value: payload.value } };
    }
    case AudienceFact.CAREGIVER_STATUS: {
      const raw = payload.state;
      if (
        typeof raw !== 'string' ||
        !(CAREGIVER_STATES as readonly string[]).includes(
          raw.trim().toUpperCase(),
        )
      ) {
        errors.push(
          `CAREGIVER_STATUS: \`state\` must be one of ${CAREGIVER_STATES.join(', ')}`,
        );
        break;
      }
      return {
        fact: key,
        value: { state: raw.trim().toUpperCase() as 'HAS_ACTIVE' | 'NONE' },
      };
    }
    case AudienceFact.PROFILE_COMPLETION: {
      const gte = numberField('gte', 0, 100, true);
      const lte = numberField('lte', 0, 100, true);
      if (gte === undefined && lte === undefined) {
        errors.push(
          'PROFILE_COMPLETION: at least one of `gte` / `lte` is required',
        );
        break;
      }
      return { fact: key, value: { gte, lte } };
    }
    case AudienceFact.LAST_ACTIVITY: {
      const within = numberField('within_days', 1, 3650, true);
      const stale = numberField('stale_days', 1, 3650, true);
      if (within === undefined && stale === undefined) {
        errors.push(
          'LAST_ACTIVITY: at least one of `within_days` / `stale_days` is required',
        );
        break;
      }
      return { fact: key, value: { gte: within, lte: stale } };
    }
    case AudienceFact.REFILL_REQUEST: {
      const within = numberField('within_days', 1, 3650);
      if (within === undefined) return null;
      const statuses = Array.isArray(payload.statuses) ? payload.statuses : [];
      const bad = statuses.filter(
        (s) =>
          typeof s !== 'string' ||
          !(REFILL_REQUEST_STATUSES as readonly string[]).includes(
            s.trim().toUpperCase(),
          ),
      );
      if (bad.length)
        errors.push(
          `REFILL_REQUEST: unknown status(es) ${JSON.stringify(bad.slice(0, 3))}`,
        );
      return {
        fact: key,
        value: {
          within_days: within,
          statuses: statuses.length
            ? statuses.map((s: string) => s.trim().toUpperCase())
            : [...REFILL_REQUEST_STATUSES],
        },
      };
    }
    case AudienceFact.CONTENT_ENGAGED: {
      const within = numberField('within_days', 1, 3650);
      const kinds = Array.isArray(payload.kinds) ? payload.kinds : [];
      if (within === undefined) return null;
      if (!kinds.length) {
        errors.push(
          'CONTENT_ENGAGED: `kinds` must be a non-empty array of interaction kinds',
        );
        return null;
      }
      return {
        fact: key,
        value: {
          kinds: [
            ...new Set(
              kinds.map((k: string) => String(k).trim().toUpperCase()),
            ),
          ],
          within_days: within,
        },
      };
    }
    case AudienceFact.CONTENT_SAVED_TOPIC: {
      if (options.allow_per_user_facts !== true) {
        errors.push(
          'CONTENT_SAVED_TOPIC may only be used where one article is in scope (slot display condition or preview)',
        );
        return null;
      }
      const ids = idsField('topic_ids');
      return ids ? { fact: key, value: { ids, topic_ids: ids } } : null;
    }
    case AudienceFact.CONTENT_LESS_LIKE: {
      if (options.allow_per_user_facts !== true) {
        errors.push(
          'CONTENT_LESS_LIKE may only be used where one article is in scope (slot display condition or preview)',
        );
        return null;
      }
      const topics = Array.isArray(payload.topic_ids) ? payload.topic_ids : [];
      const articles = Array.isArray(payload.article_ids)
        ? payload.article_ids
        : [];
      if (!topics.length && !articles.length) {
        errors.push(
          'CONTENT_LESS_LIKE: at least one of `topic_ids` / `article_ids` is required',
        );
        return null;
      }
      const all = [...topics, ...articles].filter(
        (v) => typeof v !== 'string' || !UUID_PATTERN.test(v),
      );
      if (all.length) errors.push('CONTENT_LESS_LIKE: ids must be uuids');
      return { fact: key, value: { topic_ids: topics, article_ids: articles } };
    }
    case AudienceFact.JOURNEY_ENROLLED: {
      const ids = payload.journey_ids;
      if (!Array.isArray(ids) || !ids.length) {
        errors.push(
          'JOURNEY_ENROLLED: `journey_ids` must be a non-empty array',
        );
        break;
      }
      const bad = ids.filter(
        (v) => typeof v !== 'string' || !UUID_PATTERN.test(v),
      );
      if (bad.length)
        errors.push(
          'JOURNEY_ENROLLED: journey ids must be uuids of existing journeys',
        );
      return {
        fact: key,
        value: { journey_ids: ids as string[], status: 'ANY' },
      };
    }
    default:
      errors.push(`fact "${key}" has no evaluator in this build`);
      return null;
  }
  return null;
}

interface WalkState {
  errors: string[];
  warnings: string[];
  predicates: number;
  groups: number;
  max_depth: number;
  facts: Set<AudienceFact>;
}

function walk(
  input: unknown,
  depth: number,
  options: ValidateRuleOptions,
  state: WalkState,
): AudienceRuleNode | null {
  state.max_depth = Math.max(state.max_depth, depth);
  if (!isRecord(input)) {
    state.errors.push('a rule node must be an object');
    return null;
  }
  if (depth > (options.max_depth ?? MAX_RULE_DEPTH)) {
    state.errors.push(
      `rule nesting exceeds the limit of ${options.max_depth ?? MAX_RULE_DEPTH} levels`,
    );
    return null;
  }

  if (input.op === 'NOT') {
    const child = walk(input.child, depth + 1, options, state);
    return child ? { op: 'NOT', child } : null;
  }

  if (input.op === 'AND' || input.op === 'OR') {
    const children = Array.isArray(input.children) ? input.children : null;
    state.groups += 1;
    if (!children) {
      state.errors.push(`${input.op} needs a \`children\` array`);
      return null;
    }
    if (children.length < 2) {
      state.errors.push(`${input.op} needs at least two children`);
      return null;
    }
    if (children.length > MAX_GROUP_SIZE) {
      state.errors.push(
        `${input.op} accepts at most ${MAX_GROUP_SIZE} children`,
      );
      return null;
    }
    const nodes = children
      .map((child) => walk(child, depth + 1, options, state))
      .filter((n): n is AudienceRuleNode => n !== null);
    if (nodes.length < 2) return null;
    return { op: input.op, children: nodes };
  }

  state.predicates += 1;
  if (state.predicates > MAX_PREDICATES) {
    // Reported once, not once per offending predicate: the admin panel shows this
    // list verbatim, and twenty-four identical lines hide every other error.
    if (state.predicates === MAX_PREDICATES + 1) {
      state.errors.push(`a rule may use at most ${MAX_PREDICATES} predicates`);
    }
    return null;
  }
  const predicate = validatePredicate(
    input.fact,
    input.value,
    options,
    state.errors,
    state.warnings,
  );
  if (predicate) state.facts.add(predicate.fact);
  return predicate;
}

export function validateAudienceRule(
  input: unknown,
  options: ValidateRuleOptions = {},
): RuleValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const state: WalkState = {
    errors,
    warnings,
    predicates: 0,
    groups: 0,
    max_depth: 0,
    facts: new Set(),
  };

  const node = walk(input, 1, options, state);
  const referenced_ids: Record<string, string[]> = {};
  if (node) collectIds(node, referenced_ids);

  if (node && state.predicates === 0) {
    errors.push('a rule needs at least one predicate');
  }

  const facts_used = [...state.facts];
  const joining_facts = facts_used.filter((fact) =>
    JOINING_FACTS.includes(fact),
  ).length;
  const complexity = ruleQueryComplexity({
    predicates: state.predicates,
    joining_facts,
    max_depth: state.max_depth,
  });
  if (node && complexity > MAX_QUERY_COMPLEXITY) {
    errors.push(
      `this rule needs an estimated ${complexity} query-complexity units; the budget is ${MAX_QUERY_COMPLEXITY}. Split it into two rules or drop a joined dimension.`,
    );
  }

  return {
    node: node as AudienceRuleNode,
    errors,
    warnings,
    referenced_ids,
    facts_used,
    metrics: {
      predicates: state.predicates,
      groups: state.groups,
      max_depth: state.max_depth,
      joining_facts,
      complexity,
      budget: MAX_QUERY_COMPLEXITY,
    },
  };
}

/**
 * Turns a validation failure into the API error, with the offending reasons in
 * the message so the admin panel can show them without guessing.
 */
export function assertRuleValid(
  result: RuleValidationResult,
): AudienceRuleNode {
  if (result.errors.length) {
    throw new BadRequestException({
      error_code: 'AUDIENCE_RULE_INVALID',
      message: 'The audience rule was rejected',
      details: result.errors,
    });
  }
  return result.node;
}
