import { AudienceFact } from '../enums/audience-fact.enum';
import {
  ageFrom,
  deriveTreatmentStage,
  evaluateRule,
  evaluateRuleNode,
} from './rule-evaluator';
import { subjectFixture } from '../spec-fixtures';
import { UserRole } from '../../auth/enums/user-role.enum';

/**
 * Rules are evaluated against the reader's own rows — which is why the evaluator
 * is pure and needs no database: given the same picture of a person it must give
 * the same answer as the SQL compiler, and this file is the half of that pair.
 * (The other half is the estimate, which runs the compiled SQL for real.)
 */
const NOW = new Date('2026-09-06T12:00:00Z');

describe('audience rule evaluator', () => {
  it('computes age from the date of birth, not from a stored integer', () => {
    expect(ageFrom(new Date('1980-05-05'), NOW)).toBe(46);
    expect(ageFrom(null, NOW)).toBe(null);
  });

  it('treats an unknown age as a failed match rather than a wildcard', () => {
    const subject = subjectFixture({ patient: { date_of_birth: null } });
    expect(
      evaluateRule(
        { fact: AudienceFact.AGE, value: { gte: 40 } },
        subject,
        NOW,
      ),
    ).toBe(false);
  });

  it('matches a medication the reader actually takes, by id', () => {
    const subject = subjectFixture({
      medications: {
        active_ids: ['med-1'],
        condition_ids: ['cond-1'],
        has_any_active: true,
      },
    });
    expect(
      evaluateRule(
        { fact: AudienceFact.MEDICATION, value: { ids: ['med-1'] } },
        subject,
        NOW,
      ),
    ).toBe(true);
    expect(
      evaluateRule(
        { fact: AudienceFact.MEDICATION, value: { ids: ['med-2'] } },
        subject,
        NOW,
      ),
    ).toBe(false);
    expect(
      evaluateRule(
        {
          fact: AudienceFact.MEDICATION,
          value: { ids: ['med-1', 'med-2'], mode: 'ALL' },
        },
        subject,
        NOW,
      ),
    ).toBe(false);
  });

  it('combines children with AND, OR and NOT', () => {
    const subject = subjectFixture({
      user: { role: UserRole.PATIENT },
      adherence: { rate: 0.5, taken: 5, total: 10 },
    });
    const node = {
      op: 'AND' as const,
      children: [
        { fact: AudienceFact.ROLE, value: { roles: [UserRole.PATIENT] } },
        {
          op: 'NOT' as const,
          child: {
            fact: AudienceFact.HAS_ACTIVE_TREATMENT,
            value: { value: true },
          },
        },
        { fact: AudienceFact.ADHERENCE, value: { window_days: 30, lte: 0.6 } },
      ],
    };
    expect(evaluateRuleNode(node, subject, NOW)).toBe(true);
  });

  it('refuses to guess an adherence rate out of an empty window', () => {
    // rate === null is "nothing was recorded", which must not read as "bad
    // adherence" and start pushing reminder content at a new patient.
    const subject = subjectFixture({ adherence: { rate: null } });
    expect(
      evaluateRule(
        { fact: AudienceFact.ADHERENCE, value: { window_days: 30, lte: 0.8 } },
        subject,
        NOW,
      ),
    ).toBe(false);
  });

  it('derives the treatment stage from plan dates, and says NONE when there is nothing', () => {
    const day = 86_400_000;
    const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * day);
    const until = (daysAhead: number) =>
      new Date(NOW.getTime() + daysAhead * day);

    expect(deriveTreatmentStage([], NOW).stage).toBe('NONE');
    expect(
      deriveTreatmentStage(
        [{ start_date: at(5), end_date: until(90), is_active: false }],
        NOW,
      ).stage,
    ).toBe('NONE');
    expect(
      deriveTreatmentStage(
        [{ start_date: at(2), end_date: until(90), is_active: true }],
        NOW,
      ).stage,
    ).toBe('INITIATION');
    expect(
      deriveTreatmentStage(
        [{ start_date: at(90), end_date: until(90), is_active: true }],
        NOW,
      ).stage,
    ).toBe('MAINTENANCE');
    expect(
      deriveTreatmentStage(
        [{ start_date: at(90), end_date: until(5), is_active: true }],
        NOW,
      ).stage,
    ).toBe('TAPERING');
    // An open-ended plan has no taper, so it cannot be reported as one.
    expect(
      deriveTreatmentStage(
        [{ start_date: at(90), end_date: null, is_active: true }],
        NOW,
      ),
    ).toEqual({
      stage: 'MAINTENANCE',
      started_days_ago: 90,
      ending_in_days: null,
    });
  });

  it('cools content the reader has already pushed away', () => {
    const subject = subjectFixture({
      content: {
        less_like_topic_ids: ['topic-9'],
        article_id: 'a1',
        less_like_article_ids: ['a1'],
      },
    });
    expect(
      evaluateRule(
        {
          fact: AudienceFact.CONTENT_LESS_LIKE,
          value: { topic_ids: ['topic-9'] },
        },
        subject,
        NOW,
      ),
    ).toBe(true);
  });
});
