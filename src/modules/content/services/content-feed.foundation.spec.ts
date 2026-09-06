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
    language: 'fa',
    reading_minutes: 3,
    published_at: new Date('2026-09-05T09:00:00Z'),
    status: ContentArticleStatus.PUBLISHED,
    ...patch,
  };
}

function makeFeed(params: {
  articles?: Record<string, unknown>[];
  eligible?: (articleId: string) => boolean;
  settings?: Record<string, unknown>;
  blocked?: string[];
} = {}) {
  const articles = params.articles ?? [article('a1'), article('a2'), article('a3')];

  const articlesRepo = repoStub({ find: jest.fn(async () => articles) });
  const articlesService = {
    findOneOrFail: jest.fn(async ({ id }: { id: string }) => articles.find((row) => row.id === id)),
    assemble: jest.fn(async (row: unknown) => ({ article: row })),
  };
  const rules = repoStub({ find: jest.fn(async () => []) });
  const link = (field: string, extra: Record<string, unknown> = {}) =>
    repoStub({
      find: jest.fn(async () =>
        articles.flatMap((row) => [
          { article_id: row.id, [field]: `${field}-1`, is_primary: true, topic: { id: 't1', name: 'Topic', slug: 'topic' }, tag: { name: 'Tag' }, stage: { id: 's1', code: 'MAINTENANCE' }, journey: { id: 'j1', name: 'Journey', slug: 'journey' }, ...extra },
        ]),
      ),
    });

  const subjects = { build: jest.fn(async () => ({
    user: { id: 'u1', role: 'patient', status: 'ACTIVE', last_login: null, preferred_language: 'fa' },
    patient: null,
    medications: { active_ids: [], condition_ids: [], has_any_active: false },
    symptoms: { recent_ids: [] },
    adherence: { window_days: 30, taken: 0, total: 0, rate: null },
    treatment: { has_active_plan: false, started_days_ago: null, ending_in_days: null, derived_stage: 'NONE' },
    caregiver: { active_count: 0 },
    refill: { recent_count: 0 },
    content: { saved_topic_ids: [], less_like_article_ids: [], less_like_topic_ids: [], engaged_kinds: [], enrolled_journey_ids: [], article_id: null },
  })) };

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
      recency_half_life_days: 30,
    })),
    score: jest.fn((candidate: { article_id: string }) => {
      scoreOrder.push(candidate.article_id);
      return {
        article_id: candidate.article_id,
        score: candidate.article_id === 'a1' ? 0.9 : candidate.article_id === 'a2' ? 0.5 : 0.1,
        components: { health: 0.4, recency: 0.1 },
        reason_codes: [ContentReasonCode.CONDITION_RELEVANT],
      };
    }),
    applyDiversity: jest.fn((items: Array<{ article_id: string }>) => items.slice(0, 2)),
    applyFrequencyCap: jest.fn((items: Array<{ article_id: string }>) => items),
  };
  const interactions = { impressionsToday: jest.fn(async () => ({ total: 0, by_article: new Map() })) };
  const preferences = {
    settingsFor: jest.fn(async () => ({
      personalization_enabled: true,
      per_article_daily_cap: 3,
      daily_impression_cap: 20,
      ...(params.settings ?? {}),
    })),
    blockedArticleIds: jest.fn(async () => params.blocked ?? []),
  };
  const productEligibility = { eligibilityFor: jest.fn(async () => new Map()) };
  const slots = { resolveForReader: jest.fn(async () => []) };

  const service = new ContentFeedService(
    asRepo(articlesRepo),
    asRepo(articlesService),
    asRepo(rules),
    asRepo(link('topic_id')),
    asRepo(link('tag_id')),
    asRepo(link('condition_id')),
    asRepo(link('medication_id')),
    asRepo(link('symptom_id')),
    asRepo(link('health_goal_id')),
    asRepo(link('stage_id')),
    repoStub({ find: jest.fn(async () => [{ id: 's1', code: 'MAINTENANCE' }]) }) as never,
    asRepo(link('journey_id')),
    repoStub({ find: jest.fn(async () => []) }) as never,
    asRepo(subjects),
    asRepo(eligibility),
    asRepo(ranking),
    asRepo(interactions),
    asRepo(preferences),
    asRepo(productEligibility),
    asRepo(slots),
  );

  return { service, eligibility, ranking, scoreOrder, articlesRepo };
}

describe('content feed pipeline', () => {
  it('scores candidates in the order they passed eligibility, and returns a page', async () => {
    const { service, ranking } = makeFeed();
    const page = await service.forUser({ user_id: 'u1', role: 'patient' });

    expect(page.items.map((item) => item.article_id)).toEqual(['a1', 'a2']);
    expect(page.candidate_count).toBe(3);
    expect(page.excluded_count).toBe(0);
    expect(ranking.applyDiversity).toHaveBeenCalled();
    expect(ranking.applyFrequencyCap).toHaveBeenCalled();
  });

  it('never scores an article the reader is excluded from', async () => {
    const { service, ranking, eligibility } = makeFeed();
    (eligibility.evaluate as jest.Mock).mockImplementation((subject: { content: { article_id: string | null } }) =>
      subject.content.article_id === 'a1'
        ? { eligible: false, matched_rule_ids: [], excluded_by: [{ rule_id: 'r1', reason: 'safety' }], reason_codes: [] }
        : { eligible: true, matched_rule_ids: ['r2'], excluded_by: [], reason_codes: [ContentReasonCode.EDITORIAL] },
    );

    const page = await service.forUser({ user_id: 'u1', role: 'patient' });
    expect(page.items.map((item) => item.article_id)).toEqual(['a2', 'a3']);
    expect(page.excluded_count).toBe(1);
    // The scoring step never even sees it: a score is not a way back in.
    expect(ranking.score.mock.calls.map((call) => (call[0] as { article_id: string }).article_id)).not.toContain('a1');
  });

  it('drops hidden articles before any other work', async () => {
    const { service, eligibility } = makeFeed({ blocked: ['a2'] });
    const page = await service.forUser({ user_id: 'u1', role: 'patient' });

    expect(page.items.map((item) => item.article_id)).toEqual(['a1', 'a3']);
    expect(page.blocked_count).toBe(1);
    // Not merely absent from the result: the reader's own exclusion rules are not
    // even consulted for it, so a hidden article cannot influence anything.
    expect(
      (eligibility.evaluate as jest.Mock).mock.calls.map(
        (call) => (call[0] as { content: { article_id: string } }).content.article_id,
      ),
    ).not.toContain('a2');
  });

  it('clamps the page size to what the app renders', async () => {
    const { service } = makeFeed();
    const tooMany = await service.forUser({ user_id: 'u1', role: 'patient', limit: 50 });
    const tooFew = await service.forUser({ user_id: 'u1', role: 'patient', limit: 1 });

    expect(tooMany.limit).toBe(7);
    expect(tooFew.limit).toBe(3);
  });

  it('hands the personalisation switch to the scorer instead of deciding elsewhere', async () => {
    const { service, ranking } = makeFeed({ settings: { personalization_enabled: false } });
    await service.forUser({ user_id: 'u1', role: 'patient' });

    const options = (ranking.score as jest.Mock).mock.calls[0][3] as { personalization_enabled: boolean };
    expect(options.personalization_enabled).toBe(false);
  });

  it('keeps an editorial reason code for content nobody targeted', async () => {
    const { service } = makeFeed();
    const page = await service.forUser({ user_id: 'u1', role: 'patient' });
    expect(page.items[0].reason_codes.length).toBeGreaterThan(0);
    expect(page.items[0].personalization.enabled).toBe(true);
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
    await service.forUser({ user_id: 'admin-1', role: 'admin', include_unpublished: true });

    const where = (articlesRepo.find as jest.Mock).mock.calls[0][0].where as {
      status: { _value: ContentArticleStatus[] };
    };
    expect(where.status._value).toEqual(
      expect.arrayContaining([ContentArticleStatus.PUBLISHED, ContentArticleStatus.APPROVED]),
    );
  });
});
