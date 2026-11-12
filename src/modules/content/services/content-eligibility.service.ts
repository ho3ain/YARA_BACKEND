import { Injectable } from '@nestjs/common';

import type { EffectiveAudienceRule } from '../rules/audience-rule.composition';
import { evaluateRule } from '../rules/rule-evaluator';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import { AudienceFact } from '../enums/audience-fact.enum';
import type {
  AudienceRuleNode,
  AudienceSubject,
} from '../rules/audience-rule.types';

/**
 * Decides, for one reader, whether a piece of content may be shown at all.
 *
 * Order matters and is not configurable: an exclusion is applied before an
 * inclusion, and before any scoring, because "this reader must not see it" cannot
 * be outweighed by a high relevance score. An article with no audience rule is
 * treated as untargeted editorial content (visible, with `EDITORIAL` as the
 * reason) rather than hidden — an editor who has not finished targeting should
 * see a warning in the admin flow, not a silently empty app.
 */
export interface EligibilityResult {
  eligible: boolean;
  /** Why the reader matched, from the inclusion rules that fired. */
  matched_rule_ids: string[];
  /** Why the reader was blocked, with the exclusion's stored reason. */
  excluded_by: Array<{ rule_id: string; reason: string | null }>;
  reason_codes: ContentReasonCode[];
}

/** Facts that indicate a clinical need on the reader's side. */
const FACT_REASON = new Map<AudienceFact, ContentReasonCode>([
  [AudienceFact.MEDICATION, ContentReasonCode.MEDICATION_RELEVANT],
  [AudienceFact.CONDITION, ContentReasonCode.CONDITION_RELEVANT],
  [AudienceFact.SYMPTOM, ContentReasonCode.SYMPTOM_RELEVANT],
  [AudienceFact.TREATMENT_STAGE, ContentReasonCode.TREATMENT_STAGE_RELEVANT],
  [AudienceFact.ADHERENCE, ContentReasonCode.ADHERENCE_SUPPORT],
  [AudienceFact.PROFILE_COMPLETION, ContentReasonCode.PROFILE_COMPLETION],
  [AudienceFact.CAREGIVER_STATUS, ContentReasonCode.CAREGIVER_RELEVANT],
  [AudienceFact.CONTENT_ENGAGED, ContentReasonCode.BEHAVIOR_RELEVANT],
  [AudienceFact.JOURNEY_ENROLLED, ContentReasonCode.JOURNEY_RELEVANT],
]);

function collectFacts(node: AudienceRuleNode, out: Set<AudienceFact>): void {
  if ('op' in node) {
    if (node.op === 'NOT') collectFacts(node.child, out);
    else node.children.forEach((child) => collectFacts(child, out));
    return;
  }
  out.add(node.fact);
}

@Injectable()
export class ContentEligibilityService {
  evaluate(
    subject: AudienceSubject,
    rules: readonly EffectiveAudienceRule[],
    now: Date = new Date(),
  ): EligibilityResult {
    // Composed input: the subject's own rules plus any segment it inherits, in
    // the order `rules/audience-rule.composition` decided. Nothing here knows
    // whether it is judging an article or a campaign, which is what lets the
    // campaign path reuse this exact decision instead of copying it.
    const active = rules.filter((rule) => rule.enabled && rule.rule);

    const excluded_by = active
      .filter((rule) => rule.effect === 'EXCLUDE')
      .filter((rule) =>
        evaluateRule(rule.rule as unknown as AudienceRuleNode, subject, now),
      )
      .map((rule) => ({ rule_id: rule.id, reason: rule.reason ?? null }));

    if (excluded_by.length) {
      return {
        eligible: false,
        matched_rule_ids: [],
        excluded_by,
        reason_codes: [],
      };
    }

    const inclusions = active.filter((rule) => rule.effect === 'INCLUDE');
    if (!inclusions.length) {
      return {
        eligible: true,
        matched_rule_ids: [],
        excluded_by: [],
        reason_codes: [ContentReasonCode.EDITORIAL],
      };
    }

    const matched = inclusions.filter((rule) =>
      evaluateRule(rule.rule as unknown as AudienceRuleNode, subject, now),
    );
    if (!matched.length) {
      return {
        eligible: false,
        matched_rule_ids: [],
        excluded_by: [],
        reason_codes: [],
      };
    }

    const facts = new Set<AudienceFact>();
    matched.forEach((rule) =>
      collectFacts(rule.rule as unknown as AudienceRuleNode, facts),
    );
    const reason_codes = [...FACT_REASON.entries()]
      .filter(([fact]) => facts.has(fact))
      .map(([, code]) => code);

    return {
      eligible: true,
      matched_rule_ids: matched.map((rule) => rule.id),
      excluded_by: [],
      reason_codes: reason_codes.length
        ? reason_codes
        : [ContentReasonCode.EDITORIAL],
    };
  }
}
