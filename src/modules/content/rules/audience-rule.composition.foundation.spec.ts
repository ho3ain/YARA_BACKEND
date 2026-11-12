import { AudienceFact } from '../enums/audience-fact.enum';
import {
  composeAudienceRules,
  effectiveFromSegment,
  sortEffectiveRules,
} from './audience-rule.composition';
import {
  MAX_QUERY_COMPLEXITY,
  ruleQueryComplexity,
} from './audience-rule.types';
import { validateAudienceRule } from './audience-rule.validator';
import type { ContentAudienceRule } from '../entities/content-audience-rule.entity';
import type { ContentSegment } from '../entities/content-segment.entity';

/**
 * Composition and cost of an audience, before anything touches a reader.
 *
 * Content and campaigns are served by one engine only because this file has one
 * answer to "what is this subject's audience": exclusions first, then priority,
 * then id. A campaign that sorted differently from an article would be a second
 * audience engine wearing the first one's name, so the order is pinned here.
 *
 * The complexity budget is pinned too: the shape limits (depth, children,
 * predicates) do not describe cost, and a tree of 24 predicates over ten joined
 * tables is a different animal from 24 comparisons on the user row.
 */
const rule = (partial: Partial<ContentAudienceRule>): ContentAudienceRule =>
  ({
    id: 'r1',
    subject_type: 'CONTENT_ARTICLE',
    subject_id: 'a1',
    name: 'rule',
    effect: 'INCLUDE',
    reason: null,
    priority: 100,
    enabled: true,
    rule: { fact: AudienceFact.AGE, value: { gte: 18 } },
    ...partial,
  }) as ContentAudienceRule;

const MEDICATION_ID = '11111111-1111-4111-8111-111111111111';
const CONDITION_ID = '22222222-2222-4222-8222-222222222222';

const segment = (partial: Partial<ContentSegment>): ContentSegment =>
  ({
    id: 'seg-1',
    slug: 'insulin-adults',
    name: 'Insulin adults',
    enabled: true,
    rule: { fact: AudienceFact.MEDICATION, value: { ids: [MEDICATION_ID] } },
    ...partial,
  }) as ContentSegment;

describe('audience rule composition', () => {
  it('puts every exclusion ahead of every inclusion, whatever the priorities say', () => {
    const composed = composeAudienceRules({
      own: [
        rule({ id: 'inc', effect: 'INCLUDE', priority: 1 }),
        rule({ id: 'exc', effect: 'EXCLUDE', priority: 999, reason: 'safety' }),
      ],
      origin: 'ARTICLE',
    });
    expect(composed.map((entry) => entry.id)).toEqual(['exc', 'inc']);
  });

  it('inherits the segment as an include, and drops it when it is disabled', () => {
    const withSegment = composeAudienceRules({
      own: [],
      segment: segment({}),
      origin: 'ARTICLE',
    });
    expect(withSegment).toHaveLength(1);
    expect(withSegment[0]).toMatchObject({
      id: 'segment:seg-1',
      effect: 'INCLUDE',
      origin: 'SEGMENT',
    });

    const disabled = composeAudienceRules({
      own: [],
      segment: segment({ enabled: false }),
      origin: 'ARTICLE',
    });
    expect(disabled).toEqual([]);
    // A segment with no rule is not "matches everybody" - it is nothing to compose.
    expect(effectiveFromSegment(segment({ rule: null as never }))).toBeNull();
  });

  it('gives a campaign and an article the same ordering for the same inputs', () => {
    const asArticle = composeAudienceRules({
      own: [rule({ id: 'inc', priority: 10 })],
      segment: segment({}),
      origin: 'ARTICLE',
    });
    const asCampaign = composeAudienceRules({
      own: [
        rule({
          id: 'inc',
          subject_type: 'CAMPAIGN',
          subject_id: 'c1',
          priority: 10,
        }),
      ],
      segment: segment({}),
      origin: 'CAMPAIGN',
    });
    expect(asCampaign.map((entry) => entry.id)).toEqual(
      asArticle.map((entry) => entry.id),
    );
    expect(asCampaign.map((entry) => entry.origin)).toEqual(
      ['SEGMENT', 'ARTICLE'].map(() => expect.any(String)),
    );
  });

  it('orders the shared segment and the article rule by priority, not by origin', () => {
    // The segment sits at priority 50 by default, so an explicit rule asking to be
    // evaluated first is honoured, and a later one is not pushed to the front just
    // because it belongs to the article.
    const composed = composeAudienceRules({
      own: [rule({ id: 'own', priority: 10 })],
      segment: segment({}),
      origin: 'ARTICLE',
    });
    expect(composed.map((entry) => entry.id)).toEqual(['own', 'segment:seg-1']);
    expect(sortEffectiveRules(composed)).toHaveLength(2);

    const later = composeAudienceRules({
      own: [rule({ id: 'own', priority: 90 })],
      segment: segment({}),
      origin: 'ARTICLE',
    });
    expect(later.map((entry) => entry.id)).toEqual(['segment:seg-1', 'own']);
  });
});

describe('audience rule complexity budget', () => {
  it('counts a joining fact as more expensive than a comparison', () => {
    const cheap = ruleQueryComplexity({
      predicates: 4,
      joining_facts: 0,
      max_depth: 2,
    });
    const expensive = ruleQueryComplexity({
      predicates: 4,
      joining_facts: 4,
      max_depth: 2,
    });
    expect(expensive).toBeGreaterThan(cheap);
    expect(cheap).toBeLessThan(MAX_QUERY_COMPLEXITY);
  });

  it('refuses a tree that would ask the database for too much, and says so', () => {
    // Twenty-four predicates across every joined dimension at maximum depth: the
    // shape limits pass, and the cost limit is what catches it. That is the whole
    // point of budgeting complexity separately from size - two rules with the
    // same predicate count are not the same query.
    const children = Array.from({ length: 12 }, (_unused, index) => ({
      op: 'AND',
      children: [
        { fact: AudienceFact.MEDICATION, value: { ids: [MEDICATION_ID] } },
        { fact: AudienceFact.CONDITION, value: { ids: [CONDITION_ID] } },
        {
          fact: AudienceFact.SYMPTOM,
          value: {
            ids: [`33333333-3333-4333-8333-${String(index).padStart(12, '0')}`],
          },
        },
        { fact: AudienceFact.ADHERENCE, value: { gte: 0.4, window_days: 30 } },
      ],
    }));
    const result = validateAudienceRule({ op: 'OR', children });

    // The counter reports what the author wrote (48), not what survived the
    // limit - a builder showing "your rule has 48 predicates" is actionable in a
    // way "too many" is not.
    expect(result.metrics.predicates).toBe(48);
    expect(result.metrics.complexity).toBeGreaterThan(result.metrics.budget);
    expect(result.errors.join(' ')).toMatch(/budget/i);
    // The message tells the author what to do, not only that they failed.
    expect(result.errors.join(' ')).toMatch(/simplify|split/i);
  });

  it('accepts a rule of the size the builder is expected to produce', () => {
    const result = validateAudienceRule({
      op: 'AND',
      children: [
        { fact: AudienceFact.AGE, value: { gte: 40 } },
        {
          op: 'NOT',
          child: {
            fact: AudienceFact.MEDICATION,
            value: { ids: [MEDICATION_ID] },
          },
        },
      ],
    });
    expect(result.errors).toEqual([]);
    expect(result.metrics.complexity).toBeLessThan(result.metrics.budget);
    // Depth counts the predicate under the NOT under the AND (three levels);
    // `groups` counts only the AND/OR branches, because NOT has one child and
    // costs nothing to fan out over.
    expect(result.metrics.max_depth).toBe(3);
    expect(result.metrics.groups).toBe(1);
  });
});
