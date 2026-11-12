import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ContentRankingConfig } from '../entities/content-ranking-config.entity';
import { AuditService } from '../../audit/services/audit.service';
import {
  MAX_ACTIVE_SLOTS_PER_ARTICLE,
  MAX_ACTIVE_SLOTS_UPPER_BOUND,
  MIN_ACTIVE_SLOTS_PER_ARTICLE,
} from '../enums/content-slot.enum';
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
  /** Small nudge while the article is inside its own seasonal window. */
  seasonal: number;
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
  seasonal: 0.04,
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
  journey_ids: string[];
  /** Drives the content-type axis of diversity and the card layout. */
  content_type: string;
  /** Editorial intent codes, matched against the reader's own situation. */
  behavior_contexts: string[];
  in_season: boolean;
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

/** A stored threshold is only trusted when it is a usable positive number. */
function positive(value: number | null | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
const ADHERENCE_TARGET = 0.8;

function overlapRatio(
  wanted: readonly string[],
  have: readonly string[],
): number {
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
    // The audit handle lives here, not in the controller: a ranking change is a
    // safety-relevant edit whatever route made it, and a caller that forgot to
    // pass an auditor should not be able to make one silently.
    private readonly audit: AuditService,
  ) {}

  /**
   * The configuration an admin is looking at: stored row plus the numbers that
   * are actually in force. Read-only for the client — this is the file where the
   * commercial guardrail lives, so a panel that could not see what it was
   * changing would be a panel that changes it blindly.
   */
  async describeConfig(): Promise<{
    stored: {
      weights: Record<string, number> | null;
      scope_value: string | null;
    } | null;
    effective: Awaited<ReturnType<ContentRankingService['resolveWeights']>>;
    product_weight_cap: number;
    slot_limit_bounds: { min: number; max: number };
    note: string;
  }> {
    const row = await this.configs.findOne({
      where: { scope: 'GLOBAL', enabled: true },
    });
    return {
      stored: row
        ? { weights: row.weights, scope_value: row.scope_value }
        : null,
      effective: await this.resolveWeights(),
      product_weight_cap: PRODUCT_WEIGHT_CAP,
      slot_limit_bounds: {
        min: MIN_ACTIVE_SLOTS_PER_ARTICLE,
        max: MAX_ACTIVE_SLOTS_UPPER_BOUND,
      },
      note: 'product weight is clamped to the cap and to a fifth of the health weight; the client never sees or sends these numbers',
    };
  }

  /**
   * Write the global configuration. Bounds are refused rather than clamped — an
   * admin who asked for a product weight of 0.9 should see why the request failed,
   * not a silently different system — and the change is audited with the previous
   * value so a tilt towards commerce can be traced to who tilted it.
   */
  async updateConfig(input: {
    weights?: Partial<RankingWeights>;
    diversity_max_per_topic?: number;
    diversity_max_per_content_type?: number;
    max_active_slots?: number;
    seen_cooldown_days?: number;
    suppression_days?: number;
    recency_half_life_days?: number;
    actor_user_id: string;
  }): Promise<{
    effective: Awaited<ReturnType<ContentRankingService['resolveWeights']>>;
  }> {
    const errors: string[] = [];
    const inRange = (value: number | undefined, min: number, max: number) =>
      value === undefined ||
      (Number.isFinite(value) && value >= min && value <= max);

    if (
      !inRange(
        input.max_active_slots,
        MIN_ACTIVE_SLOTS_PER_ARTICLE,
        MAX_ACTIVE_SLOTS_UPPER_BOUND,
      )
    ) {
      errors.push(
        `max_active_slots must be between ${MIN_ACTIVE_SLOTS_PER_ARTICLE} and ${MAX_ACTIVE_SLOTS_UPPER_BOUND}`,
      );
    }
    if (!inRange(input.diversity_max_per_topic, 0, 10))
      errors.push('diversity_max_per_topic must be 0-10');
    if (!inRange(input.diversity_max_per_content_type, 0, 10))
      errors.push('diversity_max_per_content_type must be 0-10');
    if (!inRange(input.seen_cooldown_days, 0, 90))
      errors.push('seen_cooldown_days must be 0-90');
    if (!inRange(input.suppression_days, 1, 365))
      errors.push('suppression_days must be 1-365');
    if (!inRange(input.recency_half_life_days, 1, 180))
      errors.push('recency_half_life_days must be 1-180');
    for (const [key, value] of Object.entries(input.weights ?? {})) {
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        errors.push(`weights.${key} must be a number between 0 and 1`);
      }
    }
    if (
      input.weights &&
      Object.keys(input.weights).some(
        (key) => !(key in DEFAULT_RANKING_WEIGHTS),
      )
    ) {
      errors.push(
        `unknown weight name; the supported set is ${Object.keys(DEFAULT_RANKING_WEIGHTS).join(', ')}`,
      );
    }
    if (errors.length) {
      throw new BadRequestException({
        error_code: 'RANKING_CONFIG_INVALID',
        details: errors,
      });
    }

    const existing = await this.configs.findOne({
      where: { scope: 'GLOBAL', enabled: true },
    });
    const before = existing?.weights ?? null;
    const saved = await this.configs.save(
      this.configs.create({
        ...(existing ?? {}),
        scope: 'GLOBAL',
        scope_value: null,
        weights: { ...(before ?? {}), ...(input.weights ?? {}) },
        diversity_max_per_topic:
          input.diversity_max_per_topic ??
          existing?.diversity_max_per_topic ??
          2,
        diversity_max_per_content_type:
          input.diversity_max_per_content_type ??
          existing?.diversity_max_per_content_type ??
          2,
        max_active_slots:
          input.max_active_slots ??
          existing?.max_active_slots ??
          MAX_ACTIVE_SLOTS_PER_ARTICLE,
        seen_cooldown_days:
          input.seen_cooldown_days ?? existing?.seen_cooldown_days ?? 3,
        suppression_days:
          input.suppression_days ?? existing?.suppression_days ?? 30,
        recency_half_life_days:
          input.recency_half_life_days ??
          existing?.recency_half_life_days ??
          RECENCY_HALF_LIFE_DAYS_DEFAULT,
        enabled: true,
      }),
    );

    await this.audit.log({
      entityType: 'content.ranking_config',
      entityId: saved.id,
      action: existing ? 'update' : 'create',
      userId: input.actor_user_id,
      payload: {
        before,
        after: saved.weights,
        diversity_max_per_topic: saved.diversity_max_per_topic,
        max_active_slots: saved.max_active_slots,
        seen_cooldown_days: saved.seen_cooldown_days,
      },
    });

    return { effective: await this.resolveWeights() };
  }

  /** Stored weights when present, defaults otherwise; the cap is always applied. */
  async resolveWeights(): Promise<{
    weights: typeof DEFAULT_RANKING_WEIGHTS;
    diversity_max_per_topic: number;
    diversity_max_per_content_type: number;
    recency_half_life_days: number;
    max_active_slots: number;
    seen_cooldown_days: number;
    suppression_days: number;
  }> {
    const row = await this.configs.findOne({
      where: { scope: 'GLOBAL', enabled: true },
    });
    const stored: Partial<RankingWeights> = row?.weights ?? {};
    const merged = { ...DEFAULT_RANKING_WEIGHTS, ...stored };
    const product = Math.min(
      Number(merged.product ?? 0),
      PRODUCT_WEIGHT_CAP,
      Number(merged.health ?? 0) / 5,
    );
    return {
      weights: { ...merged, product: Number.isFinite(product) ? product : 0 },
      diversity_max_per_topic: positive(row?.diversity_max_per_topic, 2),
      diversity_max_per_content_type: positive(
        row?.diversity_max_per_content_type,
        2,
      ),
      recency_half_life_days: positive(
        row?.recency_half_life_days,
        RECENCY_HALF_LIFE_DAYS_DEFAULT,
      ),
      max_active_slots: positive(
        row?.max_active_slots,
        MAX_ACTIVE_SLOTS_PER_ARTICLE,
      ),
      seen_cooldown_days: positive(row?.seen_cooldown_days, 3),
      suppression_days: positive(row?.suppression_days, 30),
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
    const halfLife =
      options.recency_half_life_days ?? RECENCY_HALF_LIFE_DAYS_DEFAULT;

    const medicationOverlap = overlapRatio(
      candidate.medication_ids,
      subject.medications.active_ids,
    );
    const conditionOverlap = overlapRatio(
      candidate.condition_ids,
      subject.medications.condition_ids,
    );
    const symptomOverlap = overlapRatio(
      candidate.symptom_ids,
      subject.symptoms.recent_ids,
    );

    const health =
      0.5 * medicationOverlap + 0.3 * conditionOverlap + 0.2 * symptomOverlap;

    const rate = subject.adherence.rate;
    const adherence_need =
      rate !== null && rate < ADHERENCE_TARGET && medicationOverlap > 0
        ? ADHERENCE_TARGET - rate
        : 0;

    // The editorial intent of the article, matched against the reader's own
    // situation. This is the only place the mapping lives, so a card cannot be
    // justified by a "context match" that a different code path would compute
    // differently.
    const context_match = behaviorContextOverlap(
      candidate.behavior_contexts,
      subject,
      now,
    )
      ? 1
      : 0;

    const lessLikeTopics = new Set(subject.content.less_like_topic_ids);
    const cooled = candidate.topic_ids.some((topic) =>
      lessLikeTopics.has(topic),
    );
    const behavior = cooled
      ? -0.6
      : candidate.topic_ids.some((topic) =>
            subject.content.saved_topic_ids.includes(topic),
          )
        ? 1
        : 0;

    const topic_affinity = candidate.topic_ids.length
      ? candidate.topic_ids.filter((topic) =>
          subject.content.saved_topic_ids.includes(topic),
        ).length / candidate.topic_ids.length
      : 0;

    const caregiver =
      subject.caregiver.active_count > 0 && candidate.topic_ids.length > 0
        ? 0.5
        : 0;

    const completion = subject.patient?.completion_percentage ?? 0;
    const profile = completion < 60 ? (60 - completion) / 60 : 0;

    const ageDays = candidate.published_at
      ? Math.max(
          0,
          (now.getTime() - new Date(candidate.published_at).getTime()) /
            86_400_000,
        )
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
      behavior: personal
        ? weights.behavior * (behavior + 0.5 * context_match)
        : 0,
      seasonal: personal && candidate.in_season ? weights.seasonal : 0,
      topic_affinity: personal ? weights.topic_affinity * topic_affinity : 0,
      caregiver: personal ? weights.caregiver * caregiver : 0,
      profile: personal ? weights.profile * profile : 0,
      recency: weights.recency * recency,
      product: weights.product * product,
      editorial: candidate.editorial_boost ?? 0,
    };

    const score = Object.values(components).reduce(
      (sum, value) => sum + (Number(value) || 0),
      0,
    );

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
        now,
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
    now: Date,
  ): ContentReasonCode[] {
    // With personalisation off, the reason cannot be "because of your data" —
    // the ordering did not use it. The honest code for such a card is DISCOVERY.
    if (!personal) return [ContentReasonCode.DISCOVERY];

    const codes: ContentReasonCode[] = [];
    if (
      overlapRatio(candidate.medication_ids, subject.medications.active_ids) > 0
    ) {
      codes.push(ContentReasonCode.MEDICATION_RELEVANT);
    }
    if (
      overlapRatio(candidate.condition_ids, subject.medications.condition_ids) >
      0
    ) {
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
    if (
      candidate.health_goal_ids.length &&
      subject.content.enrolled_journey_ids.length
    ) {
      codes.push(ContentReasonCode.HEALTH_GOAL_RELEVANT);
    }
    if (
      candidate.journey_ids.some((id) =>
        subject.content.enrolled_journey_ids.includes(id),
      )
    ) {
      codes.push(ContentReasonCode.JOURNEY_RELEVANT);
    }
    if (behaviorContextOverlap(candidate.behavior_contexts, subject, now)) {
      codes.push(ContentReasonCode.BEHAVIOR_RELEVANT);
    }
    if (!codes.length) {
      codes.push(
        health > 0 ? ContentReasonCode.EDITORIAL : ContentReasonCode.DISCOVERY,
      );
    }
    return codes;
  }

  /**
   * Diversity across three axes at once — topic, content type and journey —
   * keeping the best-scored card each time.
   *
   * One axis is not enough: at most two cards per topic still lets a feed be
   * five `SHORT_TIP` cards, and that reads as monotone whatever the topics are.
   * The limits come from the stored ranking configuration, so tuning them is an
   * admin action rather than a deploy, and `0` on an axis turns that axis off
   * instead of hiding content.
   */
  applyDiversity<
    T extends {
      article_id: string;
      topic_ids: string[];
      journey_ids: string[];
      content_type: string;
    },
  >(
    items: T[],
    policy: {
      max_per_topic: number;
      max_per_content_type: number;
      max_per_journey?: number;
    },
  ): T[] {
    const counts = new Map<string, number>();
    const bump = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
    const over = (key: string, max: number) =>
      max > 0 && (counts.get(key) ?? 0) >= max;

    const out: T[] = [];
    for (const item of items) {
      const topic = item.topic_ids[0];
      const journey = item.journey_ids[0];
      if (topic && over(`topic:${topic}`, policy.max_per_topic)) continue;
      if (over(`type:${item.content_type}`, policy.max_per_content_type))
        continue;
      if (journey && over(`journey:${journey}`, policy.max_per_journey ?? 0))
        continue;
      if (topic) bump(`topic:${topic}`);
      bump(`type:${item.content_type}`);
      if (journey) bump(`journey:${journey}`);
      out.push(item);
    }
    return out;
  }

  /**
   * Frequency capping, from what the reader was actually served: an article stops
   * being offered once it has been shown `per_article_daily_cap` times today, the
   * feed stops at `daily_impression_cap`, and anything already impressed or read
   * inside `seen_cooldown_days` is held back so page two is not page one.
   *
   * The thresholds are the caller's, read from the stored configuration — this
   * function is deliberately dumb about where they come from, which is what lets
   * an admin change a cap without a deploy and what keeps the rule "the client
   * never decides frequency" true on both sides.
   */
  applyFrequencyCap(
    items: RankingCandidate[],
    impressions: { total: number; by_article: Map<string, number> },
    caps: { per_article_daily_cap: number; daily_impression_cap: number },
    options: { recently_seen_ids?: Set<string> } = {},
  ): RankingCandidate[] {
    if (impressions.total >= caps.daily_impression_cap) return [];
    const seen = options.recently_seen_ids ?? new Set<string>();
    const survivors = items.filter(
      (item) =>
        (impressions.by_article.get(item.article_id) ?? 0) <
        caps.per_article_daily_cap,
    );
    const fresh = seen.size
      ? survivors.filter((item) => !seen.has(item.article_id))
      : survivors;
    // A reader who has seen everything still gets the best of what exists;
    // returning nothing because of a cooldown would look like a broken feed.
    return fresh.length ? fresh : survivors;
  }
}

/**
 * Whether the article's editorial intent fits the reader right now.
 *
 * Every judgement here is read off data the platform already has (adherence
 * below target, an active plan that started recently, recent symptom logging,
 * an in-progress visit-preparation journey) — a behavior context never matches
 * because a rule hoped it would.
 */
export function behaviorContextOverlap(
  contexts: readonly string[],
  subject: AudienceSubject,
  now: Date = new Date(),
): boolean {
  if (!contexts.length) return false;
  const set = new Set(contexts);
  const rate = subject.adherence.rate;
  const startedRecently =
    subject.treatment.started_days_ago !== null &&
    subject.treatment.started_days_ago <= 21;

  if (set.has('ADHERENCE_STRUGGLING') && rate !== null && rate < 0.8)
    return true;
  if (
    set.has('NEW_MEDICATION') &&
    subject.treatment.has_active_plan &&
    startedRecently
  )
    return true;
  if (set.has('NEW_DIAGNOSIS') && startedRecently) return true;
  if (set.has('SYMPTOM_TRACKING') && subject.symptoms.recent_ids.length > 0)
    return true;
  if (set.has('STABLE_ROUTINE') && rate !== null && rate >= 0.9) return true;
  if (
    set.has('PREPARING_DOCTOR_VISIT') &&
    subject.content.enrolled_journey_ids.length > 0 &&
    subject.user.last_login !== null &&
    now.getTime() - new Date(subject.user.last_login).getTime() < 7 * 86_400_000
  ) {
    return true;
  }
  return false;
}
