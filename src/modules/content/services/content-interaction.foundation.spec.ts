import {
  ContentInteractionService,
  type RecordInteractionInput,
} from './content-interaction.service';
import { ContentInteractionKind } from '../enums/content-interaction.enum';
import { repoStub, asRepo } from '../spec-fixtures';

/**
 * Interactions are the only feedback loop the ranking has, so the one property
 * that matters is that they survive a client retry without turning into
 * "this reader liked it 40 times".
 *
 * Two shapes are folded: a state kind (save, helpful, less-like, journey start)
 * keeps one row per reader and target forever, and a counted kind keeps one row
 * per reader, target and day. A unique-index race is folded into the row that won
 * rather than returning an error the reader would see as a failed tap.
 */
function makeService(overrides: Record<string, Record<string, unknown>> = {}) {
  const rows: Array<Record<string, unknown>> = [];
  const interactions = repoStub({
    findOne: jest.fn(async () => rows[0] ?? null),
    create: jest.fn((input: Record<string, unknown>) => ({
      id: 'row-1',
      count: 1,
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => {
      rows.push(entity);
      return entity;
    }),
    ...overrides.interactions,
  });
  const articles = repoStub({
    findOne: jest.fn(async () => ({ id: 'a1', status: 'PUBLISHED' })),
    ...overrides.articles,
  });
  const campaigns = repoStub({
    findOne: jest.fn(async () => ({ id: 'c1', article_id: 'a1' })),
    ...overrides.campaigns,
  });
  const service = new ContentInteractionService(
    asRepo(interactions),
    asRepo(articles),
    asRepo(campaigns),
  );
  return { service, interactions, rows, campaigns };
}

const base: Omit<RecordInteractionInput, 'kind'> = {
  user_id: 'u1',
  role: 'patient',
  article_id: 'a1',
};

describe('content interactions', () => {
  it('rejects a kind the platform does not define', async () => {
    const { service } = makeService();
    const code = await service
      .record({ ...base, kind: 'SCROLL_PAST' as ContentInteractionKind })
      .then(
        () => undefined,
        (error: { getResponse: () => { error_code: string } }) =>
          error.getResponse().error_code,
      );
    expect(code).toBe('INTERACTION_KIND_UNKNOWN');
  });

  it('refuses to record against an unpublished article for a reader', async () => {
    const { service } = makeService({
      articles: {
        findOne: jest.fn(async () => ({ id: 'a1', status: 'DRAFT' })),
      },
    });
    const code = await service
      .record({ ...base, kind: ContentInteractionKind.SAVE })
      .then(
        () => undefined,
        (error: { getResponse: () => { error_code: string } }) =>
          error.getResponse().error_code,
      );
    expect(code).toBe('ARTICLE_NOT_PUBLISHED');
  });

  it('lets an admin record against a draft, because previews must be loggable', async () => {
    const { service, rows } = makeService({
      articles: {
        findOne: jest.fn(async () => ({ id: 'a1', status: 'DRAFT' })),
      },
    });
    await expect(
      service.record({
        ...base,
        role: 'admin',
        kind: ContentInteractionKind.IMPRESSION,
      }),
    ).resolves.toMatchObject({ deduplicated: false });
    expect(rows).toHaveLength(1);
  });

  it('folds a repeat of the same state into the existing row', async () => {
    const { service, rows } = makeService();
    const first = await service.record({
      ...base,
      kind: ContentInteractionKind.SAVE,
    });
    expect(first).toMatchObject({ count: 1, deduplicated: false });

    rows[0] = {
      id: 'row-1',
      kind: ContentInteractionKind.SAVE,
      count: 1,
      article_id: 'a1',
    };
    const second = await service.record({
      ...base,
      kind: ContentInteractionKind.SAVE,
    });
    expect(second).toMatchObject({ deduplicated: true, count: 2 });
  });

  it('computes a key that separates counted kinds by day but not stateful ones', () => {
    const dayA = new Date('2026-09-06T08:00:00Z');
    const dayB = new Date('2026-09-07T08:00:00Z');

    const impression = (at: Date) =>
      ContentInteractionService.dedupeKey(
        { ...base, kind: ContentInteractionKind.IMPRESSION },
        at,
      );
    const save = (at: Date) =>
      ContentInteractionService.dedupeKey(
        { ...base, kind: ContentInteractionKind.SAVE },
        at,
      );

    expect(impression(dayA)).not.toBe(impression(dayB));
    expect(save(dayA)).toBe(save(dayB));
  });

  it('folds a lost race against the unique index into the winning row', async () => {
    const existing = {
      id: 'winner',
      kind: ContentInteractionKind.HELPFUL,
      count: 3,
      article_id: 'a1',
    };
    const interactions = repoStub({
      findOne: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existing),
      create: jest.fn((input: Record<string, unknown>) => ({
        id: 'loser',
        count: 1,
        ...input,
      })),
      save: jest.fn(async (entity: Record<string, unknown>) => {
        if (entity.id === 'loser') {
          throw new Error(
            'duplicate key value violates unique constraint "UQ_content_interaction_dedupe"',
          );
        }
        return entity;
      }),
    });
    const service = new ContentInteractionService(
      asRepo(interactions),
      asRepo(
        repoStub({
          findOne: jest.fn(async () => ({ id: 'a1', status: 'PUBLISHED' })),
        }),
      ),
      asRepo(
        repoStub({
          findOne: jest.fn(async () => ({ id: 'c1', article_id: 'a1' })),
        }),
      ),
    );

    const result = await service.record({
      ...base,
      kind: ContentInteractionKind.HELPFUL,
    });
    expect(result).toMatchObject({
      deduplicated: true,
      id: 'winner',
      count: 4,
    });
  });

  it('counts impressions per article for the frequency cap, today only', async () => {
    const today = new Date();
    const { service, interactions } = makeService();
    (interactions.find as jest.Mock).mockResolvedValueOnce([
      { article_id: 'a1', count: 2, occurred_at: today },
      {
        article_id: 'a1',
        count: 1,
        occurred_at: new Date('2020-01-01T00:00:00Z'),
      },
      { article_id: 'a2', count: 4, occurred_at: today },
    ]);

    const summary = await service.impressionsToday('u1');
    expect(summary.by_article.get('a1')).toBe(2);
    expect(summary.total).toBe(6);
  });
});
