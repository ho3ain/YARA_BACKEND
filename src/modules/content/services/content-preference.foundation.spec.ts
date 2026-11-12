import { ContentPreferenceService } from './content-preference.service';
import { repoStub, asRepo } from '../spec-fixtures';

/**
 * Reader signals, and the reason a "less like this" button has to do more than
 * store a boolean.
 *
 * Saving an article is one row. Pushing it away is two: the article, and every
 * topic the article belongs to, each with an expiry. The topics come from the
 * article's own links rather than from the request, so a client cannot cool down
 * a topic it does not like by naming it directly — and the expiry is why the
 * signal is honest: a bad day on one subject should not silence it forever.
 */
function makeService(overrides: Record<string, Record<string, unknown>> = {}) {
  const preferences: Array<Record<string, unknown>> = [];
  const preferenceRepo = repoStub({
    find: jest.fn(async () => preferences),
    findOne: jest.fn(async () => preferences[0] ?? null),
    create: jest.fn((input: Record<string, unknown>) => ({
      id: `p${preferences.length + 1}`,
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => {
      preferences.push(entity);
      return entity;
    }),
    delete: jest.fn(async () => ({ affected: 1 })),
    ...overrides.preferences,
  });

  const settingsRows: Array<Record<string, unknown>> = [];
  const settingsRepo = repoStub({
    findOne: jest.fn(async () => settingsRows[0] ?? null),
    create: jest.fn((input: Record<string, unknown>) => ({
      user_id: input.user_id,
      personalization_enabled: true,
      per_article_daily_cap: 3,
      daily_impression_cap: 20,
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => {
      settingsRows.splice(0, settingsRows.length, entity);
      return entity;
    }),
    ...overrides.settings,
  });

  const articles = repoStub({
    findOne: jest.fn(async () => ({ id: 'a1' })),
    count: jest.fn(async () => 1),
    ...overrides.articles,
  });
  const articleTopics = repoStub({
    find: jest.fn(async () => [
      { article_id: 'a1', topic_id: 't1' },
      { article_id: 'a1', topic_id: 't2' },
    ]),
    ...overrides.articleTopics,
  });

  const service = new ContentPreferenceService(
    asRepo(preferenceRepo),
    asRepo(settingsRepo),
    asRepo(articles),
    asRepo(articleTopics),
  );
  return { service, preferences, settingsRows, articleTopics };
}

describe('the saved list the app renders', () => {
  it('carries the article fields a card needs, and says so when the content is gone', async () => {
    const rows = [
      {
        id: 'p1',
        user_id: 'u1',
        kind: 'SAVED',
        target_type: 'ARTICLE',
        target_id: 'a1',
      },
      {
        id: 'p2',
        user_id: 'u1',
        kind: 'SAVED',
        target_type: 'ARTICLE',
        target_id: 'a-deleted',
      },
      {
        id: 'p3',
        user_id: 'u1',
        kind: 'SAVED',
        target_type: 'TOPIC',
        target_id: 't1',
      },
    ];
    const { service } = makeService({
      preferences: { find: jest.fn(async () => rows) },
      articles: {
        find: jest.fn(async () => [
          {
            id: 'a1',
            slug: 'first-week',
            title: 'What to expect in the first week',
            summary: 'A short, honest explanation.',
            cover_url: null,
            reading_minutes: 4,
            content_type: 'GUIDE',
            published_at: new Date('2026-09-01'),
          },
        ]),
      },
    });

    const hydrated = await service.listWithArticles('u1');
    // The reader keeps the row they created even when the article has gone: dropping
    // it silently would look like the app lost their library.
    expect(hydrated.map((row) => row.target_id)).toEqual([
      'a1',
      'a-deleted',
      't1',
    ]);
    expect(hydrated[0].article).toMatchObject({
      id: 'a1',
      title: 'What to expect in the first week',
    });
    expect(hydrated[1].article).toBeNull();
    expect(hydrated[2].article).toBeNull();
  });
});

describe('reader content preferences', () => {
  it('stores a save as one row against the article', async () => {
    const { service, preferences } = makeService();
    await service.saveArticle('u1', 'a1');
    expect(preferences).toHaveLength(1);
    expect(preferences[0]).toMatchObject({
      kind: 'SAVED',
      target_type: 'ARTICLE',
      target_id: 'a1',
      user_id: 'u1',
    });
  });

  it('cools the article and each of its topics when asked to show less', async () => {
    const { service, preferences } = makeService();
    const result = await service.lessLikeArticle({
      user_id: 'u1',
      article_id: 'a1',
      reason_code: 'wrong_time',
    });

    expect(result.topics).toBe(2);
    const kinds = preferences.map((row) => `${row.kind}:${row.target_type}`);
    expect(kinds).toEqual([
      'LESS_LIKE:ARTICLE',
      'LESS_LIKE:TOPIC',
      'LESS_LIKE:TOPIC',
    ]);
    // Hiding an article is permanent; cooling a topic is not. That asymmetry is
    // the difference between "not this piece" and "never speak of this again".
    const [article, ...topics] = preferences;
    expect(article.expires_at).toBeNull();
    expect(topics.every((row) => row.expires_at instanceof Date)).toBe(true);
  });

  it('refuses to cool an article that does not exist', async () => {
    const { service } = makeService({
      articles: {
        findOne: jest.fn(async () => null),
        count: jest.fn(async () => 0),
      },
    });
    await expect(service.hideArticle('u1', 'nope')).rejects.toThrow(
      /ARTICLE_NOT_FOUND/,
    );
  });

  it('keeps only article targets in the feed block list', async () => {
    const { service, preferences } = makeService();
    preferences.push(
      { kind: 'HIDDEN', target_type: 'ARTICLE', target_id: 'a1' },
      { kind: 'HIDDEN', target_type: 'TOPIC', target_id: 't9' },
    );
    (
      service as unknown as { preferences: { find: jest.Mock } }
    ).preferences.find.mockResolvedValueOnce([
      { kind: 'HIDDEN', target_type: 'ARTICLE', target_id: 'a1' },
      { kind: 'HIDDEN', target_type: 'TOPIC', target_id: 't9' },
    ]);

    await expect(service.blockedArticleIds('u1')).resolves.toEqual(['a1']);
  });

  it('records a helpful rating as a reason on the article, not as a new kind', async () => {
    const { service, preferences } = makeService();
    await service.feedback({ user_id: 'u1', article_id: 'a1', helpful: true });
    expect(preferences[0]).toMatchObject({
      kind: 'INTERESTED',
      reason_code: 'helpful',
    });
  });

  it('honours the personalisation opt-out as a stored switch', async () => {
    const { service, settingsRows } = makeService();
    await service.updateSettings('u1', { personalization_enabled: false });
    expect(settingsRows[0]).toMatchObject({ personalization_enabled: false });
  });

  it('refuses a cap that would make the feed useless', async () => {
    const { service } = makeService();
    await expect(
      service.updateSettings('u1', { per_article_daily_cap: -1 }),
    ).rejects.toThrow(/PER_ARTICLE_CAP_OUT_OF_RANGE/);
    await expect(
      service.updateSettings('u1', { daily_impression_cap: 0 }),
    ).rejects.toThrow(/DAILY_IMPRESSION_CAP_OUT_OF_RANGE/);
  });

  it('rejects an unknown preference kind instead of writing a row nobody reads', async () => {
    const { service } = makeService();
    await expect(
      service.set({
        user_id: 'u1',
        kind: 'WEEKLY_DIGEST' as never,
        target_type: 'ARTICLE',
        target_id: 'a1',
      }),
    ).rejects.toThrow(/PREFERENCE_KIND|kind/i);
  });
});

describe('reader content preference reason codes', () => {
  it('accepts a rating reason on a rating, and a push-away reason on a less-like', async () => {
    const { service, preferences } = makeService();
    await service.feedback({ user_id: 'u1', article_id: 'a1', helpful: false });
    await service.lessLikeArticle({
      user_id: 'u1',
      article_id: 'a1',
      reason_code: 'too_long',
    });
    expect(preferences.map((row) => row.reason_code)).toEqual([
      'not_helpful',
      'too_long',
      'too_long',
      'too_long',
    ]);
  });

  it('rejects a reason that belongs to the other kind', async () => {
    const { service } = makeService();
    await expect(
      service.set({
        user_id: 'u1',
        kind: 'LESS_LIKE',
        target_type: 'ARTICLE',
        target_id: 'a1',
        reason_code: 'helpful',
      }),
    ).rejects.toThrow(/reason_code for LESS_LIKE/);
  });

  it('rejects a reason on a row that has no business having one', async () => {
    const { service } = makeService();
    await expect(
      service.set({
        user_id: 'u1',
        kind: 'SAVED',
        target_type: 'ARTICLE',
        target_id: 'a1',
        reason_code: 'too_basic',
      }),
    ).rejects.toThrow(/carries no reason code/);
  });
});
