import { ContentFeedService } from './content-feed.service';
import { ContentArticleStatus } from '../enums/content-status.enum';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import { repoStub, asRepo } from '../spec-fixtures';

/**
 * The order of the pipeline is the product, so it is tested as an order and not
 * as a formula.
 *
 * What must stay true no matter how the scoring changes: a reader who is excluded
 * is removed *before* anything is scored (a high score must never rescue content
 * the reader is not allowed to see), a blocked article is removed even earlier,
 * the frequency cap runs after scoring but before the page is cut, and the page
 * size is clamped to what the app is designed to render.
 */
function article(id: string, patch: Record<string, unknown> = {}) {
  return {
    id,
    slug: `slug-${id}`,
    title: `Article ${id}`,
    summary: 'Summary',
    cover_url: null,
    // A real row always carries both: the feed copies them straight into the card,
    // so a fixture without them would describe an article the schema cannot store.
    language: 'fa',
    content_type: 'GUIDE',
    reading_minutes: 3,
    published_at: new Date('2026-09-05T09:00:00Z'),
    status: ContentArticleStatus.PUBLISHED,
    ...patch,
  };
}

function makeFeed(
  params: {
    articles?: Record<string, unknown>[];
    eligible?: (articleId: string) => boolean;
    settings?: Record<string, unknown>;
    blocked?: string[];
    campaigns?: Record<string, unknown>;
    /** Resolved slot rows for every article, as the slot engine would return them. */
    slots?: Record<string, unknown>[];
    /** The row `findOneOrFail` answers with, for the reader detail surface. */
    detail?: Record<string, unknown>;
    /** Preference rows the detail surface reads back as the reader's own state. */
    preferences?: Record<string, unknown>[];
  } = {},
) {
  const articles = params.articles ?? [
    article('a1'),
    article('a2'),
    article('a3'),
  ];

  const articlesRepo = repoStub({ find: jest.fn(async () => articles) });
  const articlesService = {
    findOneOrFail: jest.fn(async (input: { id?: string } | string) => {
      if (params.detail) return params.detail;
      const id = typeof input === 'string' ? input : input?.id;
      return articles.find((row) => row.id === id);
    }),
    assemble: jest.fn(async (row: unknown) => ({ article: row })),
  };
  const rules = repoStub({ find: jest.fn(async () => []) });
  const link = (field: string, extra: Record<string, unknown> = {}) =>
    repoStub({
      find: jest.fn(async () =>
        articles.flatMap((row) => [
          {
            article_id: row.id,
            [field]: `${field}-1`,
            is_primary: true,
            topic: { id: 't1', name: 'Topic', slug: 'topic' },
            tag: { name: 'Tag' },
            stage: { id: 's1', code: 'MAINTENANCE' },
            journey: { id: 'j1', name: 'Journey', slug: 'journey' },
            ...extra,
          },
        ]),
      ),
    });

  const subjects = {
    build: jest.fn(async () => ({
      user: {
        id: 'u1',
        role: 'patient',
        status: 'ACTIVE',
        last_login: null,
        preferred_language: 'fa',
      },
      patient: null,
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
    })),
  };

  const scoreOrder: string[] = [];
  const eligibility = {
    evaluate: jest.fn((_subject: unknown, _rules: unknown) => ({
      eligible: true,
      matched_rule_ids: [],
      excluded_by: [],
      reason_codes: [ContentReasonCode.EDITORIAL],
    })),
  };
  const ranking = {
    resolveWeights: jest.fn(async () => ({
      weights: {},
      diversity_max_per_topic: 2,
      diversity_max_per_content_type: 2,
      recency_half_life_days: 30,
      max_active_slots: 3,
      seen_cooldown_days: 3,
      suppression_days: 30,
    })),
    score: jest.fn((candidate: { article_id: string }) => {
      scoreOrder.push(candidate.article_id);
      return {
        article_id: candidate.article_id,
        score:
          candidate.article_id === 'a1'
            ? 0.9
            : candidate.article_id === 'a2'
              ? 0.5
              : 0.1,
        components: { health: 0.4, recency: 0.1 },
        reason_codes: [ContentReasonCode.CONDITION_RELEVANT],
      };
    }),
    applyDiversity: jest.fn((items: Array<{ article_id: string }>) =>
      items.slice(0, 2),
    ),
    applyFrequencyCap: jest.fn((items: Array<{ article_id: string }>) => items),
  };
  const interactions = {
    impressionsToday: jest.fn(async () => ({
      total: 0,
      by_article: new Map(),
    })),
    // The cooldown set is what keeps page two from repeating page one; empty here
    // so the pipeline's own ordering is what these tests measure.
    recentlySeenArticleIds: jest.fn(async () => new Set<string>()),
    // The detail surface asks what this reader may still do to this article.
    allowedFor: jest.fn(() => []),
  };
  const preferences = {
    settingsFor: jest.fn(async () => ({
      personalization_enabled: true,
      per_article_daily_cap: 3,
      daily_impression_cap: 20,
      ...(params.settings ?? {}),
    })),
    blockedArticleIds: jest.fn(async () => params.blocked ?? []),
    list: jest.fn(async () => params.preferences ?? []),
  };
  const productEligibility = { eligibilityFor: jest.fn(async () => new Map()) };
  const slotStubs = {
    resolveForReader: jest.fn(async () => params.slots ?? []),
  };
  // Segments are looked up in one batch, and the campaign surface contributes the
  // "why now" label on a card, so both are stubbed at the seam the feed uses.
  const segments = repoStub({
    find: jest.fn(async () => []),
    // An article may carry a segment; the detail surface looks one up.
    findOne: jest.fn(async () => null),
  });
  const campaigns = {
    forReader: jest.fn(async () => ({
      items: [],
      generated_at: '2026-09-06T12:00:00.000Z',
      candidate_count: 0,
    })),
    ...(params.campaigns ?? {}),
  };

  const service = new ContentFeedService(
    asRepo(articlesRepo),
    asRepo(articlesService),
    asRepo(rules),
    asRepo(segments),
    asRepo(link('topic_id')),
    asRepo(link('tag_id')),
    asRepo(link('condition_id')),
    asRepo(link('medication_id')),
    asRepo(link('symptom_id')),
    asRepo(link('health_goal_id')),
    asRepo(link('stage_id')),
    repoStub({
      find: jest.fn(async () => [{ id: 's1', code: 'MAINTENANCE' }]),
    }) as never,
    asRepo(link('journey_id')),
    repoStub({ find: jest.fn(async () => []) }) as never,
    asRepo(subjects),
    asRepo(eligibility),
    asRepo(ranking),
    asRepo(interactions),
    asRepo(preferences),
    asRepo(productEligibility),
    asRepo(slotStubs),
    asRepo(campaigns),
  );

  return {
    service,
    eligibility,
    ranking,
    scoreOrder,
    articlesRepo,
    campaigns,
    slotStubs,
    articlesService,
  };
}

describe('content feed pipeline', () => {
  it('scores candidates in the order they passed eligibility, and returns a page', async () => {
    const { service, ranking } = makeFeed();
    const page = await service.forUser({ user_id: 'u1', role: 'patient' });

    expect(page.items.map((item) => item.content.id)).toEqual(['a1', 'a2']);
    expect(page.candidate_count).toBe(3);
    expect(page.excluded_count).toBe(0);
    expect(ranking.applyDiversity).toHaveBeenCalled();
    expect(ranking.applyFrequencyCap).toHaveBeenCalled();
  });

  it('never scores an article the reader is excluded from', async () => {
    const { service, ranking, eligibility } = makeFeed();
    (eligibility.evaluate as jest.Mock).mockImplementation(
      (subject: { content: { article_id: string | null } }) =>
        subject.content.article_id === 'a1'
          ? {
              eligible: false,
              matched_rule_ids: [],
              excluded_by: [{ rule_id: 'r1', reason: 'safety' }],
              reason_codes: [],
            }
          : {
              eligible: true,
              matched_rule_ids: ['r2'],
              excluded_by: [],
              reason_codes: [ContentReasonCode.EDITORIAL],
            },
    );

    const page = await service.forUser({ user_id: 'u1', role: 'patient' });
    expect(page.items.map((item) => item.content.id)).toEqual(['a2', 'a3']);
    expect(page.excluded_count).toBe(1);
    // The scoring step never even sees it: a score is not a way back in.
    expect(
      ranking.score.mock.calls.map((call) => call[0].article_id),
    ).not.toContain('a1');
  });

  it('drops hidden articles before any other work', async () => {
    const { service, eligibility } = makeFeed({ blocked: ['a2'] });
    const page = await service.forUser({ user_id: 'u1', role: 'patient' });

    expect(page.items.map((item) => item.content.id)).toEqual(['a1', 'a3']);
    expect(page.blocked_count).toBe(1);
    // Not merely absent from the result: the reader's own exclusion rules are not
    // even consulted for it, so a hidden article cannot influence anything.
    expect(
      (eligibility.evaluate as jest.Mock).mock.calls.map(
        (call) =>
          (call[0] as { content: { article_id: string } }).content.article_id,
      ),
    ).not.toContain('a2');
  });

  it('clamps the page size to what the app renders', async () => {
    const { service } = makeFeed();
    const tooMany = await service.forUser({
      user_id: 'u1',
      role: 'patient',
      limit: 50,
    });
    const tooFew = await service.forUser({
      user_id: 'u1',
      role: 'patient',
      limit: 1,
    });

    expect(tooMany.limit).toBe(7);
    expect(tooFew.limit).toBe(3);
  });

  it('hands the personalisation switch to the scorer instead of deciding elsewhere', async () => {
    const { service, ranking } = makeFeed({
      settings: { personalization_enabled: false },
    });
    await service.forUser({ user_id: 'u1', role: 'patient' });

    const options = (ranking.score as jest.Mock).mock.calls[0][3] as {
      personalization_enabled: boolean;
    };
    expect(options.personalization_enabled).toBe(false);
  });

  it('keeps an editorial reason code for content nobody targeted', async () => {
    const { service } = makeFeed();
    const page = await service.forUser({ user_id: 'u1', role: 'patient' });
    expect(page.items[0].reason_codes.length).toBeGreaterThan(0);
    expect(page.items[0].metadata.enabled).toBe(true);
  });

  it('does not show scheduled or approved content to a reader', async () => {
    const { service, articlesRepo } = makeFeed();
    await service.forUser({ user_id: 'u1', role: 'patient' });

    const where = (articlesRepo.find as jest.Mock).mock.calls[0][0].where as {
      status: { _operator: string; _value: ContentArticleStatus[] };
    };
    expect(where.status._value).toEqual([ContentArticleStatus.PUBLISHED]);
  });

  it('lets an admin preview include unpublished states', async () => {
    const { service, articlesRepo } = makeFeed();
    await service.forUser({
      user_id: 'admin-1',
      role: 'admin',
      include_unpublished: true,
    });

    const where = (articlesRepo.find as jest.Mock).mock.calls[0][0].where as {
      status: { _value: ContentArticleStatus[] };
    };
    expect(where.status._value).toEqual(
      expect.arrayContaining([
        ContentArticleStatus.PUBLISHED,
        ContentArticleStatus.APPROVED,
      ]),
    );
  });
});

/**
 * The contract a mobile client receives.
 *
 * The reason this is asserted separately from the pipeline is that the pipeline can
 * be correct and still be useless: if the card does not carry the resolved actions,
 * the reason codes and the scores that produced the order, the app has to ask the
 * backend again per card to render — or worse, decide some of it itself. Everything
 * the app needs to draw a card, and nothing it must not decide, is pinned here.
 */
describe('feed item contract', () => {
  const slotFixture = {
    slot_id: 'slot-1',
    position: 'AFTER_INTRO',
    kind: 'REMINDER',
    title: 'Set a reminder',
    description: null,
    target: { time: '08:00' },
    fallback_used: false,
    fallback_reason: null,
    eligible: true,
  };

  it('carries content, reason codes, actions and metadata on every card', async () => {
    const { service } = makeFeed({ slots: [slotFixture] });
    const result = await service.forUser({ user_id: 'u1', role: 'patient' });
    const item = result.items[0];

    expect(Object.keys(item).sort()).toEqual(
      [
        'actions',
        'campaign',
        'content',
        'content_type',
        'journey',
        'metadata',
        'product',
        'reason_code',
        'reason_codes',
        'slots',
      ].sort(),
    );
    expect(item.content).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        slug: expect.any(String),
        title: expect.any(String),
        summary: expect.any(String),
        content_type: expect.any(String),
        reading_minutes: expect.any(Number),
        tags: expect.any(Array),
      }),
    );
    // The render-ready action and the slot it came from, including the fallback
    // state: the app must never infer "this one did not qualify".
    expect(item.actions).toEqual([
      {
        slot_id: 'slot-1',
        kind: 'REMINDER',
        title: 'Set a reminder',
        description: null,
        target: { time: '08:00' },
        fallback_used: false,
        fallback_reason: null,
      },
    ]);
    expect(item.slots).toHaveLength(1);
    expect(item.metadata).toEqual(
      expect.objectContaining({
        enabled: true,
        score: expect.any(Number),
        factors: expect.any(Object),
        matched_rule_ids: expect.any(Array),
        candidate_position: expect.any(Number),
        diversity_group: { topic_id: 't1', content_type: expect.any(String) },
      }),
    );
  });

  it('answers only with reason codes from the enum, never with prose', async () => {
    const { service } = makeFeed();
    const result = await service.forUser({ user_id: 'u1', role: 'patient' });
    const allowed = Object.values(ContentReasonCode) as string[];
    for (const item of result.items) {
      expect(allowed).toContain(item.reason_code);
      for (const code of item.reason_codes) expect(allowed).toContain(code);
    }
    // Nothing in the payload is a display string the backend invented: keys carry
    // the content, and the content's own editorial title is the only prose.
    const payload = JSON.stringify(result.items);
    expect(payload).not.toMatch(/because|since you|based on your/i);
  });

  it('ships the thresholds it applied, and no reader state the app should own', async () => {
    const { service } = makeFeed();
    const result = await service.forUser({ user_id: 'u1', role: 'patient' });
    expect(result.policy).toEqual({
      diversity_max_per_topic: 2,
      diversity_max_per_content_type: 2,
      seen_cooldown_days: 3,
      per_article_daily_cap: 3,
      daily_impression_cap: 20,
      max_active_slots: 3,
    });
    expect(result).toEqual(
      expect.objectContaining({
        page: 1,
        limit: expect.any(Number),
        has_more: expect.any(Boolean),
        generated_at: expect.any(String),
        candidate_count: expect.any(Number),
        excluded_count: expect.any(Number),
        blocked_count: expect.any(Number),
        seen_held_back_count: expect.any(Number),
      }),
    );
  });

  it('never carries the rule text, the clinical rows or the contact columns', async () => {
    const { service } = makeFeed({ slots: [slotFixture] });
    const result = await service.forUser({ user_id: 'u1', role: 'patient' });

    // Key-based rather than substring-based: the card does carry `matched_rule_ids`,
    // and it must — the app shows nothing from them, but support can explain a
    // ranking without querying the database. What may not appear is the rule body,
    // the reader's clinical identifiers, or any contact column.
    const keys = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(walk);
        return;
      }
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          keys.add(key);
          walk(child);
        }
      }
    };
    walk(result);
    for (const forbidden of [
      'rule',
      'predicate',
      'op',
      'effect',
      'sql',
      'excluded_by',
      'phone_number',
      'date_of_birth',
      'password_hash',
      'condition_ids',
      'recent_ids',
      'active_ids',
      'national_code',
    ]) {
      expect({ forbidden, present: keys.has(forbidden) }).toEqual({
        forbidden,
        present: false,
      });
    }
    const payload = JSON.stringify(result);
    expect(payload).not.toMatch(/"reason":"[a-z ]{20,}/);
    // Reasons are codes, so the app can localise them; and the ids are ids.
    for (const item of result.items) {
      for (const id of item.metadata.matched_rule_ids) {
        expect(typeof id).toBe('string');
      }
    }
  });
});

describe('the reader detail projection', () => {
  /**
   * `assemble()` loads `author` for the admin surface, and `User` is an account row:
   * email, phone number, password hash, salt. The reader route must not carry it.
   */
  it('does not ship the author account row to a device', async () => {
    const { service, articlesService } = makeFeed({
      detail: {
        id: 'a1',
        title: 'What to expect in the first week',
        status: ContentArticleStatus.PUBLISHED,
        published_at: null,
        author_user_id: 'u9',
        author: {
          user_id: 'u9',
          email: 'editor@example.org',
          phone_number: '09120000000',
          password_hash: 'a-real-looking-hash',
          salt: 'a-real-looking-salt',
        },
      },
    });

    const view = await service.detailForUser({
      user_id: 'u1',
      role: 'PATIENT',
      article_id: 'a1',
    });

    expect(view.content.article).not.toHaveProperty('author');
    // What a device can actually read is the JSON, so that is what is asserted.
    const serialised = JSON.parse(
      JSON.stringify(view.content.article),
    ) as Record<string, unknown>;
    for (const secret of [
      'email',
      'phone_number',
      'password_hash',
      'salt',
      'author',
    ]) {
      expect(serialised).not.toHaveProperty(secret);
    }
    // The byline column the reader does need survives.
    expect(serialised['author_user_id']).toBe('u9');

    expect(articlesService.assemble).toHaveBeenCalledWith(expect.anything(), {
      includeAudienceRules: false,
    });
    expect(view.content).not.toHaveProperty('audience_rules');
  });
});
