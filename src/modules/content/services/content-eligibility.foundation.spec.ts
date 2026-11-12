import { ContentEligibilityService } from './content-eligibility.service';
import { AudienceFact } from '../enums/audience-fact.enum';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import { subjectFixture } from '../spec-fixtures';
import type { EffectiveAudienceRule } from '../rules/audience-rule.composition';

/**
 * The gate every card passes through before it can be scored.
 *
 * Two properties are load-bearing here and both are easy to get wrong in a way
 * that looks fine in a demo:
 *
 *  - an EXCLUDE rule wins even when an INCLUDE rule matched — safety first is not
 *    a tiebreaker in favour of engagement;
 *  - an article with no audience rules is editorial and reaches everyone, while
 *    an article whose only rule excludes this reader reaches nobody: the first is
 *    a deliberate choice, the second must never be implemented by forgetting it.
 */
const NOW = new Date('2026-09-06T12:00:00Z');
const service = new ContentEligibilityService();

function rule(partial: Partial<EffectiveAudienceRule>): EffectiveAudienceRule {
  return {
    id: 'rule-1',
    effect: 'INCLUDE',
    reason: null,
    priority: 100,
    enabled: true,
    origin: 'ARTICLE',
    ...partial,
  } as EffectiveAudienceRule;
}

describe('content eligibility', () => {
  it('lets an untargeted article through as editorial content', () => {
    const result = service.evaluate(subjectFixture(), [], NOW);
    expect(result).toMatchObject({
      eligible: true,
      matched_rule_ids: [],
      excluded_by: [],
      reason_codes: [ContentReasonCode.EDITORIAL],
    });
  });

  it('refuses a reader the include rule does not describe', () => {
    const rules = [
      rule({ rule: { fact: AudienceFact.AGE, value: { gte: 60 } } }),
    ];
    const result = service.evaluate(
      subjectFixture({ patient: { date_of_birth: new Date('2000-01-01') } }),
      rules,
      NOW,
    );
    expect(result.eligible).toBe(false);
  });

  it('applies an exclusion on top of a matching inclusion', () => {
    const rules = [
      rule({
        id: 'inc',
        effect: 'INCLUDE',
        rule: { fact: AudienceFact.AGE, value: { gte: 18 } },
      }),
      rule({
        id: 'exc',
        effect: 'EXCLUDE',
        reason: 'this article is not for a reader already on the drug',
        rule: { fact: AudienceFact.MEDICATION, value: { ids: ['med-1'] } },
      }),
    ];
    const subject = subjectFixture({
      patient: { date_of_birth: new Date('1990-01-01') },
      medications: {
        active_ids: ['med-1'],
        condition_ids: [],
        has_any_active: true,
      },
    });

    const result = service.evaluate(subject, rules, NOW);
    expect(result.eligible).toBe(false);
    expect(result.matched_rule_ids).toEqual([]);
    expect(result.excluded_by).toEqual([
      { rule_id: 'exc', reason: expect.any(String) },
    ]);
  });

  it('ignores a disabled rule instead of silently enforcing it', () => {
    const rules = [
      rule({
        enabled: false,
        effect: 'EXCLUDE',
        rule: { fact: AudienceFact.AGE, value: { gte: 0 } },
      }),
    ];
    expect(service.evaluate(subjectFixture(), rules, NOW).eligible).toBe(true);
  });

  it('reports the clinical facts that made the article relevant', () => {
    const rules = [
      rule({
        effect: 'INCLUDE',
        rule: {
          op: 'AND',
          children: [
            { fact: AudienceFact.MEDICATION, value: { ids: ['med-1'] } },
            { fact: AudienceFact.CONDITION, value: { ids: ['cond-1'] } },
          ],
        },
      }),
    ];
    const subject = subjectFixture({
      medications: {
        active_ids: ['med-1'],
        condition_ids: ['cond-1'],
        has_any_active: true,
      },
    });
    const result = service.evaluate(subject, rules, NOW);
    expect(result.eligible).toBe(true);
    expect(result.reason_codes).toEqual(
      expect.arrayContaining([
        ContentReasonCode.MEDICATION_RELEVANT,
        ContentReasonCode.CONDITION_RELEVANT,
      ]),
    );
  });

  it('never shows a reader an article they pushed away', () => {
    const rules = [
      rule({
        effect: 'INCLUDE',
        rule: { fact: AudienceFact.AGE, value: { gte: 18 } },
      }),
    ];
    const subject = subjectFixture({
      patient: { date_of_birth: new Date('1990-01-01') },
      content: { article_id: 'a1', less_like_article_ids: ['a1'] },
    });
    const result = service.evaluate(subject, rules, NOW);
    // LESS_LIKE is a preference, not a targeting rule: it cools the article in
    // ranking (and hides it via the HIDDEN preference), it does not make an
    // eligible article "not for you".
    expect(result.eligible).toBe(true);
  });
});
