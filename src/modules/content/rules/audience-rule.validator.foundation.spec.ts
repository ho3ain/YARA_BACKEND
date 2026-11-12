import { UserRole } from '../../auth/enums/user-role.enum';
import {
  assertRuleValid,
  UNSUPPORTED_FACTS,
  validateAudienceRule,
} from './audience-rule.validator';
import {
  MAX_GROUP_SIZE,
  MAX_PREDICATES,
  MAX_RULE_DEPTH,
} from './audience-rule.types';

/**
 * The rule language is the one place an admin can express a condition, so the
 * validator is a security boundary, not a form helper.
 *
 * What it has to refuse: raw SQL or a hand-written expression (the DSL is data,
 * and the compiler that turns it into a query is the backend's); a free-text name
 * where an id belongs — `"Aspirin"` would silently match nothing while looking
 * correct; a fact this database cannot answer; and trees big enough to become a
 * denial of service on the audience-estimate endpoint.
 */
describe('audience rule validator', () => {
  it('accepts a nested AND/OR/NOT tree over supported facts', () => {
    const result = validateAudienceRule({
      op: 'AND',
      children: [
        { fact: 'AGE', value: { gte: 40, lte: 70 } },
        { fact: 'ROLE', value: { roles: [UserRole.PATIENT] } },
        {
          op: 'NOT',
          child: {
            fact: 'MEDICATION',
            value: { ids: ['11111111-1111-4111-8111-111111111111'] },
          },
        },
      ],
    });

    expect(result.errors).toEqual([]);
    expect(result.facts_used).toEqual(
      expect.arrayContaining(['AGE', 'ROLE', 'MEDICATION']),
    );
  });

  it('rejects a fact this schema cannot answer, and says why', () => {
    for (const [fact, reason] of Object.entries(UNSUPPORTED_FACTS)) {
      const result = validateAudienceRule({ fact, value: { values: ['x'] } });
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors.join(' ')).toContain(fact);
      expect(reason).toBeTruthy();
    }
  });

  it('refuses a medication named by text instead of by id', () => {
    const result = validateAudienceRule({
      fact: 'MEDICATION',
      value: { ids: ['Aspirin'] },
    });
    expect(result.errors.join(' ')).toMatch(/uuid|id/i);
  });

  it('collects the ids that must be checked against the owning table', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const result = validateAudienceRule({
      op: 'OR',
      children: [
        { fact: 'MEDICATION', value: { ids: [id] } },
        { fact: 'CONDITION', value: { ids: [id] } },
      ],
    });
    expect(Object.values(result.referenced_ids).flat()).toEqual([id, id]);
  });

  it('rejects an empty rule rather than treating it as "everyone"', () => {
    expect(
      validateAudienceRule({ op: 'AND', children: [] }).errors.length,
    ).toBeGreaterThan(0);
    expect(validateAudienceRule({}).errors.length).toBeGreaterThan(0);
    expect(
      validateAudienceRule('patient.age > 40').errors.length,
    ).toBeGreaterThan(0);
  });

  it('rejects an unknown operator and an unknown fact name', () => {
    expect(
      validateAudienceRule({
        op: 'XOR',
        children: [{ fact: 'AGE', value: { gte: 1 } }],
      }).errors.length,
    ).toBeGreaterThan(0);
    expect(
      validateAudienceRule({ fact: 'SHOE_SIZE', value: { gte: 42 } }).errors
        .length,
    ).toBeGreaterThan(0);
  });

  it('enforces the structural budget, so one saved rule cannot become a slow query', () => {
    const leaf = { fact: 'AGE', value: { gte: 1 } };
    const tooWide = {
      op: 'OR',
      children: Array.from({ length: MAX_GROUP_SIZE + 1 }, () => leaf),
    };
    expect(validateAudienceRule(tooWide).errors.join(' ')).toMatch(/children/i);

    let deep: Record<string, unknown> = leaf;
    for (let i = 0; i < MAX_RULE_DEPTH + 1; i += 1) {
      deep = { op: 'AND', children: [deep, leaf] };
    }
    expect(validateAudienceRule(deep).errors.join(' ')).toMatch(
      /nesting exceeds the limit/i,
    );

    // A group with one child is how a client accidentally encodes "NOT nothing";
    // it is refused so the saved rule is always what was meant.
    expect(
      validateAudienceRule({ op: 'AND', children: [leaf] }).errors.join(' '),
    ).toMatch(/two children/i);

    // Grouped so the predicate budget — not the per-group width — is what
    // rejects it: ten leaves inside each of three groups is 30 predicates.
    const tooManyPredicates = {
      op: 'AND',
      children: [1, 2, 3].map(() => ({
        op: 'OR',
        children: Array.from({ length: MAX_PREDICATES / 3 + 1 }, () => leaf),
      })),
    };
    expect(validateAudienceRule(tooManyPredicates).errors.join(' ')).toMatch(
      /predicates/i,
    );
  });

  it('bounds age and adherence ranges instead of accepting nonsense', () => {
    expect(
      validateAudienceRule({ fact: 'AGE', value: { gte: 200 } }).errors.length,
    ).toBeGreaterThan(0);
    expect(
      validateAudienceRule({
        fact: 'ADHERENCE',
        value: { window_days: 30, gte: 130 },
      }).errors.length,
    ).toBeGreaterThan(0);
    expect(
      validateAudienceRule({ fact: 'AGE', value: { gte: 40, lte: 20 } }).errors
        .length,
    ).toBeGreaterThan(0);
  });

  it('turns a failure into an API error that carries the reasons', () => {
    expect(() =>
      assertRuleValid(
        validateAudienceRule({ fact: 'AGE', value: { gte: 999 } }),
      ),
    ).toThrow(/AUDIENCE_RULE_INVALID|audience/i);
  });
});
