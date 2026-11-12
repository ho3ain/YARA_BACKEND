import { ContentAudienceRule } from '../entities/content-audience-rule.entity';
import type { ContentSegment } from '../entities/content-segment.entity';

/**
 * Turning stored rules plus an inherited segment into one flat list the
 * eligibility engine can evaluate.
 *
 * This lives as a pure module, not inside a service, because three callers need
 * the exact same answer: the feed (in batch, for many articles), the single
 * article view, and the campaign view. Composing in two places is how an
 * "audience" ends up meaning something different for a campaign than for a
 * feed card — and the second engine nobody asked for.
 *
 * `id` is what `matched_rule_ids` reports. A segment-derived entry is prefixed
 * `segment:` so an admin reading a preview can tell whether the audience came
 * from the article itself or from the segment it inherits; the id still resolves
 * to a real row in `content_segment`.
 */
export interface EffectiveAudienceRule {
  id: string;
  effect: 'INCLUDE' | 'EXCLUDE';
  reason: string | null;
  priority: number;
  enabled: boolean;
  rule: Record<string, unknown>;
  origin: 'ARTICLE' | 'CAMPAIGN' | 'SEGMENT';
}

export function effectiveFromRuleRow(
  row: ContentAudienceRule,
  origin: 'ARTICLE' | 'CAMPAIGN',
): EffectiveAudienceRule {
  return {
    id: row.id,
    effect: row.effect,
    reason: row.reason ?? null,
    priority: row.priority,
    enabled: row.enabled,
    rule: row.rule,
    origin,
  };
}

/**
 * A segment is one reusable INCLUDE tree. It is composed at read time, so editing
 * the segment changes every audience that inherits it — which is the point of
 * having a segment at all — and a disabled segment contributes nothing.
 */
export function effectiveFromSegment(
  segment: ContentSegment | null | undefined,
): EffectiveAudienceRule | null {
  if (!segment || !segment.enabled || !segment.rule) return null;
  return {
    id: `segment:${segment.id}`,
    effect: 'INCLUDE',
    reason: null,
    priority: 50,
    enabled: true,
    rule: segment.rule,
    origin: 'SEGMENT',
  };
}

/** Explicit rules win over the inherited segment on ties; exclusions always first. */
export function sortEffectiveRules(
  rules: readonly EffectiveAudienceRule[],
): EffectiveAudienceRule[] {
  return [...rules].sort((left, right) => {
    if (left.effect !== right.effect) return left.effect === 'EXCLUDE' ? -1 : 1;
    if (left.priority !== right.priority) return left.priority - right.priority;
    return left.id.localeCompare(right.id);
  });
}

export function composeAudienceRules(params: {
  own: readonly ContentAudienceRule[];
  segment?: ContentSegment | null;
  origin: 'ARTICLE' | 'CAMPAIGN';
}): EffectiveAudienceRule[] {
  const own = params.own.map((row) => effectiveFromRuleRow(row, params.origin));
  const segment = effectiveFromSegment(params.segment);
  return sortEffectiveRules(segment ? [...own, segment] : own);
}

/** Groups a batch of stored rules by the subject they belong to. */
export function groupRulesBySubject(
  rules: readonly ContentAudienceRule[],
  origin: 'ARTICLE' | 'CAMPAIGN',
): Map<string, EffectiveAudienceRule[]> {
  const grouped = new Map<string, EffectiveAudienceRule[]>();
  for (const row of rules) {
    const list = grouped.get(row.subject_id) ?? [];
    list.push(effectiveFromRuleRow(row, origin));
    grouped.set(row.subject_id, list);
  }
  for (const list of grouped.values()) sortEffectiveRules(list);
  return grouped;
}
