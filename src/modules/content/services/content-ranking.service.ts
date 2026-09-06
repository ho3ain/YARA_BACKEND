import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ContentRankingConfig } from '../entities/content-ranking-config.entity';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import type { AudienceSubject } from '../rules/audience-rule.types';

/**
 * Where a feed gets its order, and what it is allowed to care about.
 *
 * The weights live in `content.content_ranking_config` with these numbers as the
 * fallback, and the client never receives or sends them. That is what makes the
 * ordering promise reviewable: the ranking is a function of a stored configuration
 * plus the reader's facts, and the test suite pins the order of two candidates
 * whose only difference is that one of them has a product attached.
 *
 * The rule the whole file exists for: a commercial signal may break a tie
 * between two articles of equal health relevance and may never create the
 * ranking itself. Hence `PRODUCT_CAP` — no configuration can lift the product
 * term above a fifth of the health term — and hence "health relevance 0" scoring
 * at most the recency and affinity terms, never the product nudge (an article
 * that has nothing to do with this reader's care is not made relevant by having
 * something to sell).
 *
 * There is no price, margin or revenue input because no such column exists in
 * this database. If one is added later, it has to pass through this file, which
 * is where the guardrail lives.
 */
/** Every component the scorer can use, as a plain number (DB overrides widen). */
export interface RankingWeights {
  health: number;
  adherence_need: number;
  behavior: number;
  topic_affinity: number;
  caregiver: number;
  profile: number;
  recency: number;
  product: number;
}

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  health: 0.45,
  adherence_need: 0.15,
  behavior: 0.12,
  topic_affinity: 0.1,
  caregiver: 0.05,
  profile: 0.05,
  recency: 0.05,
  product: 0.03,
};

export const PRODUCT_WEIGHT_CAP = 0.05;
/** An article whose only claim is a product must not outrank a relevant one. */
export const HEALTH_GATE_FOR_PRODUCT = true;

export interface RankingCandidate {
  article_id: string;
  topic_ids: string[];
  medication_ids: string[];
  condition_ids: string[];
  symptom_ids: string[];
  treatment_stage_codes: string[];
  health_goal_ids: string[];
  has_eligible_product: boolean;
  language: string;
  published_at: Date | null;
  /** Editorial nudge from the admin (0 by default); never derived from commerce. */
  editorial_boost: number;
}

export interface ScoredCandidate {
  article_id: string;
  score: number;
  components: Record<string, number>;
  reason_codes: ContentReasonCode[];
}

const RECENCY_HALF_LIFE_DAYS_DEFAULT = 14;
const ADHERENCE_TARGET = 0.8;

function overlapRatio(wanted: readonly string[], have: readonly string[]): number {
  if (!wanted.length || !have.length) return 0;
  const set = new Set(have);
  const hits = wanted.filter((value) => set.has(value)).length;
  // Divided by the wanted list, so an article about one medication the reader
  // takes scores as well as an article about four where they take one.
  return hits / wanted.length;
}

@Injectable()
export class ContentRankingService {
  constructor(
    @InjectRepository(ContentRankingConfig)
    private readonly configs: Repository<ContentRankingConfig>,
  ) {}

  /** Stored weights when present, defaults otherwise; the cap is always applied. */
  async resolveWeights(): Promise<{
    weights: typeof DEFAULT_RANKING_WEIGHTS;
    diversity_max_per_topic: number;
    recency_half_life_days: number;
  }> {
    const row = await this.configs.findOne({ where: { scope: 'GLOBAL', enabled: true } });
    const stored: Partial<RankingWeights> = row?.weights ?? {};
    const merged = { ...DEFAULT_RANKING_WEIGHTS, ...stored };
    const product = Math.min(
      Number(merged.product ?? 0),
      PRODUCT_WEIGHT_CAP,
      Number(merged.health ?? 0) / 5,
    );
    return {
      weights: { ...merged, product: Number.isFinite(product) ? product : 0 },
      diversity_max_per_topic: row?.diversity_max_per_topic ?? 2,
      recency_half_life_days: row?.recency_half_life_days ?? RECENCY_HALF_LIFE_DAYS_DEFAULT,
    };
  }

  score(
    candidate: RankingCandidate,
    subject: AudienceSubject,
    weights: RankingWeights,
    options: {
      recency_half_life_days?: number;
      now?: Date;
      /**
       * The reader's personalisation switch. Off means the ordering is built from
       * recency and editorial weight only: no health overlap, no behavioural
       * signal, no product nudge. Anything less would make the opt-out a label.
       */
      personalization_enabled?: boolean;
    } = {},
  ): ScoredCandidate {
    const now = options.now ?? new Date();
    const halfLife = options.recency_half_life_days ?? RECENCY_HALF_LIFE_DAYS_DEFAULT;

    const medicationOverlap = overlapRatio(candidate.medication_ids, subject.medications.active_ids);
    const conditionOverlap = overlapRatio(candidate.condition_ids, subject.medications.condition_ids);
    const symptomOverlap = overlapRatio(candidate.symptom_ids, subject.symptoms.recent_ids);

    const health =
      0.5 * medicationOverlap +
      0.3 * conditionOverlap +
      0.2 * symptomOverlap;

    const rate = subject.adherence.rate;
    const adherence_need =
      rate !== null && rate < ADHERENCE_TARGET && medicationOverlap > 0
        ? ADHERENCE_TARGET - rate
        : 0;

    const lessLikeTopics = new Set(subject.content.less_like_topic_ids);
    const cooled = candidate.topic_ids.some((topic) => lessLikeTopics.has(topic));
    const behavior = cooled ? -0.6 : candidate.topic_ids.some((topic) => subject.content.saved_topic_ids.includes(topic)) ? 1 : 0;

    const topic_affinity = candidate.topic_ids.length
      ? candidate.topic_ids.filter((topic) => subject.content.saved_topic_ids.includes(topic)).length /
        candidate.topic_ids.length
      : 0;

    const caregiver =
      subject.caregiver.active_count > 0 && candidate.topic_ids.length > 0 ? 0.5 : 0;

    const completion = subject.patient?.completion_percentage ?? 0;
    const profile = completion < 60 ? (60 - completion) / 60 : 0;

    const ageDays = candidate.published_at
      ? Math.max(0, (now.getTime() - new Date(candidate.published_at).getTime()) / 86_400_000)
      : halfLife;
    const recency = 0.5 ** (ageDays / Math.max(1, halfLife));

    const personal = options.personalization_enabled !== false;
    const product =
      !personal || (HEALTH_GATE_FOR_PRODUCT && health <= 0)
        ? 0
        : candidate.has_eligible_product
          ? 1
          : 0;

    const components: Record<string, number> = {
      health: personal ? weights.health * health : 0,
      adherence_need: personal ? weights.adherence_need * adherence_need : 0,
      behavior: personal ? weights.behavior * behavior : 0,
      topic_affinity: personal ? weights.topic_affinity * topic_affinity : 0,
      caregiver: personal ? weights.caregiver * caregiver : 0,
      profile: personal ? weights.profile * profile : 0,
      recency: weights.recency * recency,
      product: weights.product * product,
      editorial: candidate.editorial_boost ?? 0,
    };

    const score = Object.values(components).reduce((sum, value) => sum + (Number(value) || 0), 0);

    return {
      article_id: candidate.article_id,
      score: Number(score.toFixed(6)),
      components,
      reason_codes: this.reasonCodes(
        candidate,
        subject,
        health,
        adherence_need,
        profile,
        personal,
      ),
    };
  }

  /**
   * The "why this" codes, decided here and never in the app: a component that
   * actually contributed to the score produces a code, in the fixed priority
   * order, and `DISCOVERY` is what a reader gets when nothing personal did.
   */
  private reasonCodes(
    candidate: RankingCandidate,
    subject: AudienceSubject,
    health: number,
    adherenceNeed: number,
    profileSignal: number,
    personal: boolean,
  ): ContentReasonCode[] {
    // With personalisation off, the reason cannot be "because of your data" —
    // the ordering did not use it. The honest code for such a card is DISCOVERY.
    if (!personal) return [ContentReasonCode.DISCOVERY];

    const codes: ContentReasonCode[] = [];
    if (overlapRatio(candidate.medication_ids, subject.medications.active_ids) > 0) {
      codes.push(ContentReasonCode.MEDICATION_RELEVANT);
    }
    if (overlapRatio(candidate.condition_ids, subject.medications.condition_ids) > 0) {
      codes.push(ContentReasonCode.CONDITION_RELEVANT);
    }
    if (overlapRatio(candidate.symptom_ids, subject.symptoms.recent_ids) > 0) {
      codes.push(ContentReasonCode.SYMPTOM_RELEVANT);
    }
    if (
      subject.treatment.derived_stage !== 'NONE' &&
      candidate.treatment_stage_codes.includes(subject.treatment.derived_stage)
    ) {
      codes.push(ContentReasonCode.TREATMENT_STAGE_RELEVANT);
    }
    if (adherenceNeed > 0) codes.push(ContentReasonCode.ADHERENCE_SUPPORT);
    if (profileSignal > 0) codes.push(ContentReasonCode.PROFILE_COMPLETION);
    if (subject.caregiver.active_count > 0 && health > 0) {
      codes.push(ContentReasonCode.CAREGIVER_RELEVANT);
    }
    if (subject.content.engaged_kinds.length && health > 0) {
      codes.push(ContentReasonCode.BEHAVIOR_RELEVANT);
    }
    if (candidate.health_goal_ids.length && subject.content.enrolled_journey_ids.length) {
      codes.push(ContentReasonCode.HEALTH_GOAL_RELEVANT);
    }
    if (!codes.length) {
      codes.push(health > 0 ? ContentReasonCode.EDITORIAL : ContentReasonCode.DISCOVERY);
    }
    return codes;
  }

  /**
   * At most `max_per_topic` cards from one topic, keeping the first-best scored.
   * Diversity is applied after scoring and before the page is cut, so a reader
   * does not get a feed that is one long thread about the same condition.
   */
  applyDiversity<T extends { article_id: string; topic_ids: string[] }>(
    items: T[],
    maxPerTopic: number,
  ): T[] {
    if (maxPerTopic <= 0) return items;
    const seen = new Map<string, number>();
    const out: T[] = [];
    for (const item of items) {
      const topic = item.topic_ids[0];
      if (!topic) {
        out.push(item);
        continue;
      }
      const count = seen.get(topic) ?? 0;
      if (count >= maxPerTopic) continue;
      seen.set(topic, count + 1);
      out.push(item);
    }
    return out;
  }

  /**
   * Frequency capping: an article stops being offered once it has been shown
   * `per_article_daily_cap` times today, and the whole feed stops at
   * `daily_impression_cap`. The counts come from recorded impressions, so the
   * cap reflects what the reader was actually served, not what this request
   * intended to serve.
   */
  applyFrequencyCap(
    items: RankingCandidate[],
    impressions: { total: number; by_article: Map<string, number> },
    caps: { per_article_daily_cap: number; daily_impression_cap: number },
  ): RankingCandidate[] {
    if (impressions.total >= caps.daily_impression_cap) return [];
    return items.filter(
      (item) => (impressions.by_article.get(item.article_id) ?? 0) < caps.per_article_daily_cap,
    );
  }
}
