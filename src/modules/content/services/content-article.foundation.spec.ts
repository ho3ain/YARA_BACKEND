import { ContentArticleService } from './content-article.service';
import { ContentArticleStatus } from '../enums/content-status.enum';
import { repoStub, asRepo } from '../spec-fixtures';

/**
 * The article lifecycle: what may be edited, when it may move, and what has to be
 * true before a reader can see it.
 *
 * The load-bearing behaviour is that the status change and the quality gate are
 * one operation. A gate that only the admin panel's "publish" button calls would
 * let a scheduled article, an import script or a future API version publish
 * unreviewed content — so the check lives here, and the tests below exercise it
 * through the same entry point every caller uses.
 */
async function codeOf(promise: Promise<unknown>): Promise<Record<string, unknown> | undefined> {
  return promise.then(
    () => undefined,
    (error: { getResponse?: () => Record<string, unknown>; message?: string }) =>
      error?.getResponse?.() ?? { error_code: `UNEXPECTED: ${(error as Error)?.message ?? String(error)}` },
  );
}

function makeService(params: {
  article?: Record<string, unknown>;
  gate?: { can_publish: boolean; blocking: string[]; warnings: string[] };
} = {}) {
  const article = {
    id: 'a1',
    slug: 'first-week',
    title: 'What to expect in the first week',
    summary: 'A short, honest explanation of the first seven days.',
    body: 'Body '.repeat(40),
    language: 'fa',
    status: params.article?.status ?? ContentArticleStatus.APPROVED,
    author_user_id: 'u1',
    main_topic_id: 't1',
    revision: 3,
    safety_reviewed_at: new Date('2026-09-01'),
    published_at: null,
    scheduled_at: null,
    ...params.article,
  };

  const articles = repoStub({
    findOne: jest.fn(async () => article),
    count: jest.fn(async () => 0),
    create: jest.fn((input: Record<string, unknown>) => ({ id: 'a1', revision: 1, ...input })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    findAndCount: jest.fn(async () => [[article], 1]),
    find: jest.fn(async () => []),
  });
  const empty = repoStub();
  const users = repoStub({ count: jest.fn(async () => 1) });
  const gate = {
    evaluate: jest.fn(() => params.gate ?? { can_publish: true, blocking: [], warnings: [] }),
  };
  const productEligibility = {
    eligibilityFor: jest.fn(async () => new Map()),
    eligibleProductIds: jest.fn(async () => []),
    assertMedicationsExist: jest.fn(async () => []),
  };
  const slotService = { listForArticle: jest.fn(async () => []), resolveForReader: jest.fn(async () => []) };
  const eligibility = { evaluate: jest.fn(() => ({ eligible: true, matched_rule_ids: [], excluded_by: [], reason_codes: [] })) };
  const subjects = { build: jest.fn(async () => ({ content: {} })) };
  const estimates = { estimateForRuleRow: jest.fn(async () => ({ estimated_count: 10 })) };
  const audit = { log: jest.fn(async () => undefined) };

  const service = new ContentArticleService(
    asRepo(articles), // content_article
    asRepo(empty), // content_article_source
    asRepo(empty), // topic links
    asRepo(empty), // tag links
    asRepo(empty), // condition links
    asRepo(empty), // medication links
    asRepo(empty), // symptom links
    asRepo(empty), // goal links
    asRepo(empty), // stage links
    asRepo(empty), // journey links
    asRepo(empty), // topics
    asRepo(empty), // tags
    asRepo(empty), // goals
    asRepo(empty), // stages
    asRepo(empty), // medications
    asRepo(empty), // conditions
    asRepo(empty), // symptoms
    asRepo(empty), // audience rules
    asRepo(empty), // slots
    asRepo(empty), // products
    asRepo(users), // auth users, for the author check
    asRepo(gate),
    asRepo(productEligibility),
    asRepo(slotService),
    asRepo(eligibility),
    asRepo(subjects),
    asRepo(estimates),
    asRepo(audit),
  );

  return { service, article, articles, users, gate, audit };
}

describe('content article lifecycle', () => {
  it('refuses a slug that another article already owns', async () => {
    const { service, articles } = makeService();
    (articles.count as jest.Mock).mockResolvedValueOnce(1);

    const response = await codeOf(
      service.create({
        title: 'A new article',
        summary: 'A summary that is long enough to be useful.',
        body: 'Body '.repeat(40),
        slug: 'first-week',
        language: 'fa',
        author_user_id: 'u1',
        actor_user_id: 'admin-1',
      }),
    );
    expect(response?.error_code).toBe('SLUG_TAKEN');
  });

  it('refuses an author that does not exist, so no article is attributed to a ghost', async () => {
    const { service, users } = makeService();
    (users.count as jest.Mock).mockResolvedValueOnce(0);

    const response = await codeOf(
      service.create({
        title: 'A new article',
        summary: 'A summary that is long enough to be useful.',
        body: 'Body '.repeat(40),
        slug: 'brand-new',
        language: 'fa',
        author_user_id: 'ghost',
        actor_user_id: 'admin-1',
      }),
    );
    expect(String(response?.error_code ?? response?.message ?? '')).toMatch(/AUTHOR/);
  });

  it('locks the text of content that is live', async () => {
    const { service } = makeService({ article: { status: ContentArticleStatus.PUBLISHED } });
    const response = await codeOf(service.update('a1', { body: 'changed quietly' }, 'admin-1'));
    expect(response?.error_code).toBe('ARTICLE_LOCKED_FOR_EDIT');
  });

  it('refuses a jump over review', async () => {
    const { service } = makeService({ article: { status: ContentArticleStatus.DRAFT } });
    const response = await codeOf(
      service.changeStatus({
        article_id: 'a1',
        to: ContentArticleStatus.PUBLISHED,
        actor_user_id: 'admin-1',
      }),
    );
    expect(response?.error_code).toBe('STATUS_TRANSITION_NOT_ALLOWED');
  });

  it('refuses to publish while the gate is blocking, and leaves the status alone', async () => {
    const { service, articles, audit } = makeService({
      gate: { can_publish: false, blocking: ['SOURCE_REQUIRED'], warnings: [] },
    });

    const response = await codeOf(
      service.changeStatus({
        article_id: 'a1',
        to: ContentArticleStatus.PUBLISHED,
        actor_user_id: 'admin-1',
      }),
    );
    expect(response?.error_code).toBe('QUALITY_GATE_FAILED');
    expect((response?.details as string[]) ?? []).toContain('SOURCE_REQUIRED');
    expect(articles.save).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('publishes when the gate passes, stamps the time and writes the audit line', async () => {
    const { service, article, articles, audit } = makeService();
    const result = await service.changeStatus({
      article_id: 'a1',
      to: ContentArticleStatus.PUBLISHED,
      actor_user_id: 'admin-1',
    });

    const written = (articles.save as jest.Mock).mock.calls[0][0] as Record<string, unknown>;
    expect(written.status).toBe(ContentArticleStatus.PUBLISHED);
    expect(written.published_at).toBeInstanceOf(Date);
    expect(result.article.id).toBe('a1');
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'content.article',
        action: 'status:published',
        userId: 'admin-1',
        payload: expect.objectContaining({ from: ContentArticleStatus.APPROVED }),
      }),
    );
    expect(articles.save).toHaveBeenCalled();
  });

  it('refuses a schedule in the past rather than publishing it silently', async () => {
    const { service } = makeService({ article: { status: ContentArticleStatus.APPROVED } });
    const response = await codeOf(
      service.schedule({ article_id: 'a1', scheduled_at: '2020-01-01T00:00:00Z', actor_user_id: 'admin-1' }),
    );
    expect(String(response?.error_code ?? '')).toMatch(/SCHEDULE/);
  });

  it('records who set a schedule, so an automatic publish has an author', async () => {
    const { service, articles } = makeService();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    await service.schedule({ article_id: 'a1', scheduled_at: future, actor_user_id: 'admin-1' });

    const written = (articles.save as jest.Mock).mock.calls[0][0] as Record<string, unknown>;
    expect(written.scheduled_by_user_id).toBe('admin-1');
    expect(written.status).toBe(ContentArticleStatus.SCHEDULED);
    expect(written.scheduled_at).toBeInstanceOf(Date);
  });

  it('reports an unknown status as an input error, not as a silent no-op', async () => {
    const { service } = makeService();
    const response = await codeOf(
      service.changeStatus({
        article_id: 'a1',
        to: 'LIVE' as ContentArticleStatus,
        actor_user_id: 'admin-1',
      }),
    );
    expect(response?.error_code).toBe('STATUS_UNKNOWN');
  });
});
