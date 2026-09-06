import {
  DEFAULT_RANKING_WEIGHTS,
  ContentRankingService,
  HEALTH_GATE_FOR_PRODUCT,
  PRODUCT_WEIGHT_CAP,
  type RankingCandidate,
} from './content-ranking.service';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import { subjectFixture, repoStub, asRepo } from '../spec-fixtures';
import type { ContentRankingConfig } from '../entities/content-ranking-config.entity';
import type { RankingWeights } from './content-ranking.service';

/**
 * Ranking is where a content platform usually turns into a shop window, so the
 * tests here are about restraint rather than cleverness:
 *
 *  - health relevance outranks everything, and a product can never be the reason
 *    an article surfaces at all (`HEALTH_GATE_FOR_PRODUCT`);
 *  - the product weight is capped twice — absolutely, and relative to the health
 *    component — because "we do not rank by margin" has to be a rule with a number
 *    in it, not a sentence in a design document;
 *  - turning personalisation off must actually turn it off.
 */
const NOW = new Date('2026-09-06T12:00:00Z');

function candidate(patch: Partial<RankingCandidate> = {}): RankingCandidate {
  return {
    article_id: 'a1',
    topic_ids: [],
    medication_ids: [],
    condition_ids: [],
    symptom_ids: [],
    treatment_stage_codes: [],
    health_goal_ids: [],
    has_eligible_product: false,
    language: 'fa',
    published_at: new Date('2026-09-05T12:00:00Z'),
    editorial_boost: 0,
    ...patch,
  };
}

function service(configRow: Partial<ContentRankingConfig> | null = null) {
  const configs = repoStub({
    findOne: jest.fn(async () => (configRow ? { ...configRow, enabled: true } : null)),
  });
  return { service: new ContentRankingService(asRepo(configs)), configs };
}

describe('content ranking', () => {
  it('keeps the product weight under the cap even if the stored config is greedy', async () => {
    const { service: ranking } = service({
      id: 'cfg',
      scope: 'GLOBAL',
      weights: { health: 0.45, product: 0.9 },
      diversity_max_per_topic: 2,
      recency_half_life_days: 30,
    } as Partial<ContentRankingConfig>);

    const { weights } = await ranking.resolveWeights();
    expect(weights.product).toBeLessThanOrEqual(PRODUCT_WEIGHT_CAP);
    expect(weights.product).toBeLessThanOrEqual(weights.health / 5);
  });

  it('falls back to the central defaults when no config row exists', async () => {
    const { service: ranking } = service(null);
    const { weights, diversity_max_per_topic } = await ranking.resolveWeights();
    expect(weights).toEqual(DEFAULT_RANKING_WEIGHTS);
    expect(diversity_max_per_topic).toBe(2);
  });

  it('scores a matching medication above an unrelated article with a product', () => {
    const { service: ranking } = service();
    const subject = subjectFixture({
      medications: { active_ids: ['med-1'], condition_ids: [], has_any_active: true },
    });

    const relevant = ranking.score(candidate({ medication_ids: ['med-1'] }), subject, DEFAULT_RANKING_WEIGHTS, {
      now: NOW,
    });
    const commercial = ranking.score(
      candidate({ has_eligible_product: true, article_id: 'a2' }),
      subject,
      DEFAULT_RANKING_WEIGHTS,
      { now: NOW },
    );

    expect(HEALTH_GATE_FOR_PRODUCT).toBe(true);
    expect(relevant.components.health).toBeGreaterThan(0);
    expect(commercial.components.health).toBe(0);
    // No health overlap at all => the product term is not allowed to carry it.
    expect(commercial.components.product).toBe(0);
    expect(relevant.score).toBeGreaterThan(commercial.score);
  });

  it('cools a topic the reader has already pushed away', () => {
    const { service: ranking } = service();
    const subject = subjectFixture({
      content: { saved_topic_ids: [], less_like_topic_ids: ['topic-1'], article_id: null },
    });
    const cooled = ranking.score(candidate({ topic_ids: ['topic-1'] }), subject, DEFAULT_RANKING_WEIGHTS, { now: NOW });
    const fresh = ranking.score(candidate({ topic_ids: ['topic-2'], article_id: 'a2' }), subject, DEFAULT_RANKING_WEIGHTS, {
      now: NOW,
    });
    expect(cooled.components.behavior).toBeLessThan(0);
    expect(cooled.score).toBeLessThan(fresh.score);
  });

  it('drops every personal component when the reader opted out', () => {
    const { service: ranking } = service();
    const subject = subjectFixture({
      medications: { active_ids: ['med-1'], condition_ids: ['cond-1'], has_any_active: true },
      content: { saved_topic_ids: ['topic-1'] },
    });
    const weights: RankingWeights = { ...DEFAULT_RANKING_WEIGHTS, health: 0.45 };
    const off = ranking.score(
      candidate({ medication_ids: ['med-1'], topic_ids: ['topic-1'], has_eligible_product: true }),
      subject,
      weights,
      { now: NOW, personalization_enabled: false },
    );
    expect(off.components.health).toBe(0);
    expect(off.components.topic_affinity).toBe(0);
    expect(off.components.product).toBe(0);
    expect(off.reason_codes).toEqual([ContentReasonCode.DISCOVERY]);
  });

  it('caps how many cards from one topic a page may carry', () => {
    const { service: ranking } = service();
    const items = [1, 2, 3, 4].map((index) =>
      candidate({ article_id: `a${index}`, topic_ids: ['topic-1'] }),
    );
    const kept = ranking.applyDiversity(items, 2);
    expect(kept).toHaveLength(2);
    expect(kept.map((item) => item.article_id)).toEqual(['a1', 'a2']);
  });

  it('stops showing a card the reader has already seen enough of today', () => {
    const { service: ranking } = service();
    const items = [candidate({ article_id: 'a1' }), candidate({ article_id: 'a2' })];
    const impressions = { total: 2, by_article: new Map([['a1', 3]]) };

    const kept = ranking.applyFrequencyCap(items, impressions, {
      per_article_daily_cap: 3,
      daily_impression_cap: 20,
    });
    expect(kept.map((item) => item.article_id)).toEqual(['a2']);

    const exhausted = ranking.applyFrequencyCap(items, { total: 20, by_article: new Map() }, {
      per_article_daily_cap: 3,
      daily_impression_cap: 20,
    });
    expect(exhausted).toEqual([]);
  });

  it('does not let a brand-new article win purely because it is new', () => {
    const { service: ranking } = service();
    const subject = subjectFixture();
    const old = ranking.score(candidate({ medication_ids: ['med-1'] }), subject, DEFAULT_RANKING_WEIGHTS, {
      now: NOW,
    });
    expect(old.components.health).toBe(0);
    expect(old.components.recency).toBeGreaterThan(0);
    expect(old.components.recency).toBeLessThanOrEqual(DEFAULT_RANKING_WEIGHTS.recency);
  });
});
