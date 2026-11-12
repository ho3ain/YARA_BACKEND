import { Injectable } from '@nestjs/common';

import {
  ContentArticle,
  ContentArticleSource,
} from '../entities/content-article.entity';
import { ContentProduct } from '../entities/content-product.entity';
import {
  ContentActionKind,
  MAX_ACTIVE_SLOTS_PER_ARTICLE,
} from '../enums/content-slot.enum';

/**
 * A single reviewable check.
 *
 * The gate is expressed as a list of checks rather than as two `if` chains so
 * the blocking list, the warning list and the score cannot disagree with each
 * other — there is exactly one place where a check is decided, and everything
 * the API returns is derived from it. An admin panel can render `checks` directly
 * instead of parsing error strings.
 */
export interface QualityGateCheck {
  id: string;
  kind: 'REQUIRED' | 'RECOMMENDED';
  passed: boolean;
  note: string | null;
}

export interface QualityGateResult {
  can_publish: boolean;
  blocking: string[];
  warnings: string[];
  /**
   * Share of satisfied checks, required ones weighted double: 0-100, and
   * advisory. It is a review *signal* for an editorial queue — the publish
   * decision is `can_publish`, never a threshold on this number, because a
   * score an admin can game by filling fields is not a safety property.
   */
  score: number;
  required_total: number;
  required_passed: number;
  recommended_total: number;
  recommended_passed: number;
  checks: QualityGateCheck[];
}

/**
 * The gate that stands between an article and a reader's feed.
 *
 * Blocking conditions are the ones where publishing would either mislead someone
 * about a health topic or offer something the app cannot honour: missing editorial
 * fields, no source, an unresolved mandatory product, a slot count above the
 * configured limit, or a safety review that was never recorded while the article
 * talks about a medication.
 *
 * Warnings are advisory by design — a missing CTA, journey, behavioural or
 * seasonal context is an editorial choice, and turning those into blockers would
 * push editors to paste filler just to get through the gate, which is worse than
 * an honest warning.
 */
export interface QualityGateInput {
  article: ContentArticle;
  links: {
    topic_ids: string[];
    tag_ids: string[];
    condition_ids: string[];
    medication_ids: string[];
    symptom_ids: string[];
    health_goal_ids: string[];
    treatment_stage_ids: string[];
    journey_ids: string[];
  };
  sources: Array<Pick<ContentArticleSource, 'title' | 'url'>>;
  /**
   * A slot projection, not the entity: the gate needs to know what the slot
   * *holds*, and that lives on the linked action. Keeping it a plain shape here
   * is what lets the gate be tested without a database or a relation graph.
   */
  slots: Array<{
    id: string;
    enabled: boolean;
    required: boolean;
    action_kind: ContentActionKind;
    fallback_action_id: string | null;
  }>;
  products: ContentProduct[];
  /** From `ContentAudienceEstimateService`; null when no rule exists. */
  audience: { estimated_count: number } | null;
  /** Product eligibility resolved against the pharmacy inventory. */
  eligible_product_ids: string[];
  /** From the ranking configuration; defaults to the MVP cap of three. */
  max_active_slots?: number;
}

const MEDICATION_MENTION = /دارو|مصرف|قرص|دوز|medication|dose/i;

@Injectable()
export class ContentQualityGateService {
  evaluate(input: QualityGateInput): QualityGateResult {
    const {
      article,
      links,
      sources,
      slots,
      products,
      audience,
      eligible_product_ids,
    } = input;
    const checks: QualityGateCheck[] = [];
    const add = (
      id: string,
      kind: QualityGateCheck['kind'],
      passed: boolean,
      note: string | null = null,
    ) => {
      checks.push({ id, kind, passed, note });
    };

    const missing = (value: string | null | undefined, min = 1) =>
      !value || value.trim().length < min;

    add('TITLE_REQUIRED', 'REQUIRED', !missing(article.title, 3));
    add('SUMMARY_REQUIRED', 'REQUIRED', !missing(article.summary, 20));
    add('BODY_REQUIRED', 'REQUIRED', !missing(article.body, 120));
    add('LANGUAGE_REQUIRED', 'REQUIRED', !missing(article.language, 2));
    add('AUTHOR_REQUIRED', 'REQUIRED', Boolean(article.author_user_id));
    add(
      'MAIN_TOPIC_REQUIRED',
      'REQUIRED',
      links.topic_ids.length > 0 || Boolean(article.main_topic_id),
    );
    add('SOURCE_REQUIRED', 'REQUIRED', sources.length > 0);
    add(
      'SOURCE_TITLE_REQUIRED',
      'REQUIRED',
      sources.length > 0 &&
        sources.every((source) => !missing(source.title, 3)),
    );

    const hasHealthContext =
      links.condition_ids.length +
        links.medication_ids.length +
        links.symptom_ids.length >
      0;
    add('HEALTH_CONTEXT_REQUIRED', 'REQUIRED', hasHealthContext);

    // An article about medication that no reviewer has signed off is the case the
    // safety review exists for; other content is not gated on it.
    const mentionsMedication =
      links.medication_ids.length > 0 ||
      MEDICATION_MENTION.test(`${article.title} ${article.summary}`);
    add(
      'SAFETY_REVIEW_REQUIRED',
      'REQUIRED',
      !mentionsMedication || Boolean(article.safety_reviewed_at),
      mentionsMedication ? 'the article talks about medication' : null,
    );

    const enabledSlots = slots.filter((slot) => slot.enabled);
    const maxSlots = input.max_active_slots ?? MAX_ACTIVE_SLOTS_PER_ARTICLE;
    add(
      `SLOT_LIMIT_${maxSlots}`,
      'REQUIRED',
      enabledSlots.length <= maxSlots,
      `enabled slots: ${enabledSlots.length}, configured limit: ${maxSlots}`,
    );

    // A mandatory slot is a promise the app has to keep: if it holds a product,
    // that product must exist *and* be eligible for this reader, otherwise the
    // article is offering a purchase the pharmacy cannot honour.
    for (const slot of enabledSlots.filter(
      (candidate) =>
        candidate.required &&
        candidate.action_kind === ContentActionKind.PRODUCT,
    )) {
      const attached = products.filter(
        (product) => product.slot_id === slot.id && product.enabled,
      );
      add(
        `REQUIRED_SLOT_HAS_NO_TARGET:${slot.id}`,
        'REQUIRED',
        attached.length > 0,
        'a required product slot with nothing attached would render as a dead button',
      );
      if (attached.length) {
        add(
          `REQUIRED_PRODUCT_NOT_ELIGIBLE:${slot.id}`,
          'REQUIRED',
          attached.some((product) => eligible_product_ids.includes(product.id)),
          'no pharmacy can currently supply the medication this slot requires',
        );
      }
    }

    add(
      'HEALTH_GOAL_RECOMMENDED',
      'RECOMMENDED',
      links.health_goal_ids.length > 0,
    );
    add(
      'TREATMENT_STAGE_RECOMMENDED',
      'RECOMMENDED',
      links.treatment_stage_ids.length > 0,
    );
    add('CALL_TO_ACTION_RECOMMENDED', 'RECOMMENDED', enabledSlots.length > 0);
    add('PRODUCT_RECOMMENDED', 'RECOMMENDED', products.length > 0);
    add('JOURNEY_RECOMMENDED', 'RECOMMENDED', links.journey_ids.length > 0);
    add('COVER_RECOMMENDED', 'RECOMMENDED', !missing(article.cover_url));
    add(
      'READING_TIME_RECOMMENDED',
      'RECOMMENDED',
      article.reading_minutes !== null && article.reading_minutes !== undefined,
    );
    add(
      'BEHAVIOR_CONTEXT_RECOMMENDED',
      'RECOMMENDED',
      (article.behavior_context?.length ?? 0) > 0,
      'without a behavioural context the article cannot be matched to a reader who needs it now',
    );
    add(
      'TEMPORAL_CONTEXT_RECOMMENDED',
      'RECOMMENDED',
      Boolean(article.seasonal_from || article.seasonal_to) ||
        (article.behavior_context?.length ?? 0) > 0,
      'a seasonal window or a behavioural context is what tells the ranker when to surface this',
    );
    add(
      'AUDIENCE_UNTARGETED',
      'RECOMMENDED',
      audience !== null,
      'the article is editorial-only and reaches every reader',
    );
    add(
      'AUDIENCE_EMPTY',
      'RECOMMENDED',
      audience === null || audience.estimated_count > 0,
      'no active reader matches the targeting rules',
    );

    return derive(checks);
  }
}

/**
 * One derivation, so `blocking`, `warnings` and `score` are always the same facts
 * seen three ways.
 */
function derive(checks: QualityGateCheck[]): QualityGateResult {
  const required = checks.filter((check) => check.kind === 'REQUIRED');
  const recommended = checks.filter((check) => check.kind === 'RECOMMENDED');
  const required_passed = required.filter((check) => check.passed).length;
  const recommended_passed = recommended.filter((check) => check.passed).length;

  const total = required.length * 2 + recommended.length;
  const earned = required_passed * 2 + recommended_passed;

  return {
    can_publish: required.every((check) => check.passed),
    blocking: required
      .filter((check) => !check.passed)
      .map((check) => check.id),
    warnings: recommended
      .filter((check) => !check.passed)
      .map((check) => (check.note ? `${check.id}: ${check.note}` : check.id)),
    score: total ? Number(((earned / total) * 100).toFixed(2)) : 100,
    required_total: required.length,
    required_passed,
    recommended_total: recommended.length,
    recommended_passed,
    checks,
  };
}
