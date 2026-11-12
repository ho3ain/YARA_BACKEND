import { UserRole } from '../auth/enums/user-role.enum';
import type { AudienceSubject } from './rules/audience-rule.types';

/**
 * Shared fixtures for the content suite. These files run with no database on
 * purpose: every rule a reader can be targeted by — the transition table, the
 * quality gate, the ranking weights, the dedupe key — is a pure decision, and a
 * pure decision deserves a pure test. Anything that only makes sense against real
 * rows (the audience estimate, stock eligibility) is exercised where it belongs:
 * against the database, in the module that owns those tables.
 */
/**
 * The overrides are deliberately loose (`Record<string, unknown>`): a fixture that
 * forced every sibling field of a nested group would be copy-pasted out of the type
 * instead of expressing the one fact under test.
 */
export function subjectFixture(
  overrides: Record<string, unknown> = {},
): AudienceSubject {
  const base: AudienceSubject = {
    user: {
      id: 'user-1',
      role: UserRole.PATIENT,
      status: 'ACTIVE',
      last_login: new Date('2026-09-01T10:00:00Z'),
      preferred_language: 'fa',
    },
    patient: {
      id: 'patient-1',
      date_of_birth: new Date('1980-05-05'),
      gender: 'male',
      completion_percentage: 60,
    },
    medications: { active_ids: [], condition_ids: [], has_any_active: false },
    symptoms: { recent_ids: [] },
    adherence: { window_days: 30, taken: 0, total: 0, rate: null },
    treatment: {
      has_active_plan: false,
      started_days_ago: null,
      ending_in_days: null,
      derived_stage: 'NONE',
    },
    caregiver: { active_count: 0 },
    refill: { recent_count: 0 },
    content: {
      saved_topic_ids: [],
      less_like_article_ids: [],
      less_like_topic_ids: [],
      engaged_kinds: [],
      enrolled_journey_ids: [],
      article_id: null,
    },
  };
  return merge(
    base as unknown as Record<string, unknown>,
    overrides,
  ) as unknown as AudienceSubject;
}

function merge(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  // A `Date` must be assigned whole. Merging it as if it were a plain object
  // produced `{}`, which then blew up inside an age check — exactly the kind of
  // fixture bug that makes a passing test worthless.
  const isPlainObject = (candidate: unknown): boolean =>
    Boolean(candidate) &&
    typeof candidate === 'object' &&
    !Array.isArray(candidate) &&
    !(candidate instanceof Date);

  for (const [key, value] of Object.entries(patch)) {
    const current = out[key];
    out[key] =
      isPlainObject(value) && isPlainObject(current)
        ? merge(
            current as Record<string, unknown>,
            value as Record<string, unknown>,
          )
        : value;
  }
  return out;
}

/** A repository double with the handful of methods these services call. */
export function repoStub(overrides: Record<string, unknown> = {}) {
  const stub: Record<string, unknown> = {
    find: jest.fn(async () => []),
    findOne: jest.fn(async () => null),
    findAndCount: jest.fn(async () => [[], 0]),
    count: jest.fn(async () => 0),
    create: jest.fn((input: Record<string, unknown>) => ({ ...input })),
    merge: jest.fn(
      (entity: Record<string, unknown>, patch: Record<string, unknown>) => ({
        ...entity,
        ...patch,
      }),
    ),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    remove: jest.fn(async () => undefined),
    delete: jest.fn(async () => ({ affected: 1 })),
    update: jest.fn(async () => ({ affected: 1 })),
    createQueryBuilder: jest.fn(() => queryBuilderStub()),
    ...overrides,
  };
  return stub;
}

export function queryBuilderStub(result: Record<string, unknown> = {}) {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  for (const method of [
    'select',
    'addSelect',
    'from',
    'innerJoin',
    'leftJoin',
    'where',
    'andWhere',
    'groupBy',
    'having',
    'orderBy',
    'limit',
    'offset',
    'setParameter',
    'setParameters',
  ]) {
    builder[method] = jest.fn(chain);
  }
  builder.getRawMany = jest.fn(async () => (result.rawMany as unknown[]) ?? []);
  builder.getRawOne = jest.fn(async () => result.rawOne ?? null);
  builder.getCount = jest.fn(async () => Number(result.count ?? 0));
  builder.getMany = jest.fn(async () => (result.many as unknown[]) ?? []);
  builder.getOne = jest.fn(async () => result.one ?? null);
  return builder;
}

export function asRepo<T>(stub: Record<string, unknown>): T {
  return stub as unknown as T;
}
