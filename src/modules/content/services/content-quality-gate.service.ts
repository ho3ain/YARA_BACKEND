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

export interface QualityGateResult {
  can_publish: boolean;
  blocking: string[];
  warnings: string[];
}

/**
 * The gate that stands between an article and a reader's feed.
 *
 * Blocking conditions are the ones where publishing would either mislead someone
 * about a health topic or offer something the app cannot honour: missing editorial
 * fields, no source, an unresolved mandatory product, a slot that exceeds the
 * three-placement limit, or a safety review that was never recorded while the
 * article talks about a medication.
 *
 * Warnings are advisory by design — a missing CTA or journey is an editorial
 * choice, and turning those into blockers would push editors to paste filler just
 * to get through the gate, which is worse than an honest warning.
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
}

const MEDICATION_MENTION = /دارو|مصرف|قرص|دوز|medication|dose/i;

@Injectable()
export class ContentQualityGateService {
  evaluate(input: QualityGateInput): QualityGateResult {
    const { article, links, sources, slots, products, audience, eligible_product_ids } = input;
    const blocking: string[] = [];
    const warnings: string[] = [];

    const missing = (value: string | null | undefined, min = 1) =>
      !value || value.trim().length < min;

    if (missing(article.title, 3)) blocking.push('TITLE_REQUIRED');
    if (missing(article.summary, 20)) blocking.push('SUMMARY_REQUIRED');
    if (missing(article.body, 120)) blocking.push('BODY_REQUIRED');
    if (missing(article.language, 2)) blocking.push('LANGUAGE_REQUIRED');
    if (!article.author_user_id) blocking.push('AUTHOR_REQUIRED');
    if (!links.topic_ids.length && !article.main_topic_id) blocking.push('MAIN_TOPIC_REQUIRED');
    if (!sources.length) blocking.push('SOURCE_REQUIRED');
    if (sources.some((source) => missing(source.title, 3))) {
      blocking.push('SOURCE_TITLE_REQUIRED');
    }

    const hasHealthContext =
      links.condition_ids.length +
        links.medication_ids.length +
        links.symptom_ids.length >
      0;
    if (!hasHealthContext) blocking.push('HEALTH_CONTEXT_REQUIRED');

    // An article about medication that no reviewer has signed off is the case the
    // safety review exists for; other content is not gated on it.
    const mentionsMedication =
      links.medication_ids.length > 0 || MEDICATION_MENTION.test(`${article.title} ${article.summary}`);
    if (mentionsMedication && !article.safety_reviewed_at) {
      blocking.push('SAFETY_REVIEW_REQUIRED');
    }

    const enabledSlots = slots.filter((slot) => slot.enabled);
    if (enabledSlots.length > MAX_ACTIVE_SLOTS_PER_ARTICLE) {
      blocking.push(`SLOT_LIMIT_${MAX_ACTIVE_SLOTS_PER_ARTICLE}`);
    }

    // A mandatory slot is a promise the app has to keep: if it holds a product,
    // that product must exist *and* be eligible for this reader, otherwise the
    // article is offering a purchase the pharmacy cannot honour.
    for (const slot of enabledSlots.filter(
      (candidate) => candidate.required && candidate.action_kind === ContentActionKind.PRODUCT,
    )) {
      const attached = products.filter(
        (product) => product.slot_id === slot.id && product.enabled,
      );
      if (!attached.length) {
        blocking.push(`REQUIRED_SLOT_HAS_NO_TARGET:${slot.id}`);
        continue;
      }
      if (!attached.some((product) => eligible_product_ids.includes(product.id))) {
        blocking.push(`REQUIRED_PRODUCT_NOT_ELIGIBLE:${slot.id}`);
      }
    }

    if (!links.health_goal_ids.length) warnings.push('HEALTH_GOAL_RECOMMENDED');
    if (!links.treatment_stage_ids.length) warnings.push('TREATMENT_STAGE_RECOMMENDED');
    if (!enabledSlots.length) warnings.push('CALL_TO_ACTION_RECOMMENDED');
    if (!products.length) warnings.push('PRODUCT_RECOMMENDED');
    if (!links.journey_ids.length) warnings.push('JOURNEY_RECOMMENDED');
    if (missing(article.cover_url)) warnings.push('COVER_RECOMMENDED');
    if (article.reading_minutes === null || article.reading_minutes === undefined) {
      warnings.push('READING_TIME_RECOMMENDED');
    }
    if (audience === null) {
      warnings.push('AUDIENCE_UNTARGETED: the article is editorial-only and reaches every reader');
    } else if (audience.estimated_count === 0) {
      warnings.push('AUDIENCE_EMPTY: no active reader matches the targeting rules');
    }

    return { can_publish: blocking.length === 0, blocking, warnings };
  }
}
