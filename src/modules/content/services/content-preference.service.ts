import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import {
  ContentPreferenceKind,
  ContentPreferenceTarget,
  ContentUserPreference,
  ContentUserSettings,
} from '../entities/content-preference.entity';
import { ContentArticle } from '../entities/content-article.entity';
import { ContentArticleTopic } from '../entities/content-article-link.entity';

/**
 * The reader's own signals: saved, hidden, "less like this", and the
 * personalisation switch.
 *
 * These rows are not a log. The feed reads them before it scores anything, so
 * "less like this" removes the article *and* cools its topics for 60 days, and a
 * reader who turns personalisation off gets editorial order instead — which is
 * the only way an opt-out is real rather than a preference that is stored and
 * ignored.
 *
 * Writes here are deliberately not mirrored into the audit log. An audit trail is
 * readable by admins by design, and "this patient hid the article about X" is
 * exactly the kind of statement that should not be copied into a table nobody
 * reviews; the signal stays in its own table.
 */
const NEGATIVE_SIGNAL_TTL_DAYS = 60;
const PREFERENCE_KINDS: readonly ContentPreferenceKind[] = [
  'SAVED',
  'HIDDEN',
  'LESS_LIKE',
  'INTERESTED',
];
const PREFERENCE_TARGETS: readonly ContentPreferenceTarget[] = [
  'ARTICLE',
  'TOPIC',
  'TAG',
  'MEDICATION',
  'CONDITION',
];
const LESS_LIKE_REASONS = [
  'not_relevant',
  'too_basic',
  'too_advanced',
  'already_know',
  'wrong_time',
] as const;

/**
 * Reason codes are a fixed vocabulary, and which codes are legal depends on the
 * kind they qualify: a rating explains an article the reader kept, a less-like
 * explains one they pushed away. A single flat list would have let the feedback
 * endpoint write `helpful` onto a LESS_LIKE row, and the admin view of "why are
 * readers unhappy with this article" would have been quietly wrong.
 */
const RATING_REASONS = [
  'helpful',
  'not_helpful',
  'too_long',
  'too_simple',
  'not_interested',
] as const;
const REASON_VOCABULARY: Record<ContentPreferenceKind, readonly string[]> = {
  SAVED: [],
  HIDDEN: [],
  INTERESTED: RATING_REASONS,
  LESS_LIKE: [...LESS_LIKE_REASONS, 'not_interested', 'too_long', 'too_simple'],
};

/** What a saved article looks like to the app: enough to render a card. */
export type SavedArticleCard = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  cover_url: string | null;
  reading_minutes: number | null;
  content_type: string;
  published_at: string | null;
};

@Injectable()
export class ContentPreferenceService {
  constructor(
    @InjectRepository(ContentUserPreference)
    private readonly preferences: Repository<ContentUserPreference>,
    @InjectRepository(ContentUserSettings)
    private readonly settings: Repository<ContentUserSettings>,
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    @InjectRepository(ContentArticleTopic)
    private readonly articleTopics: Repository<ContentArticleTopic>,
  ) {}

  async set(params: {
    user_id: string;
    kind: ContentPreferenceKind;
    target_type: ContentPreferenceTarget;
    target_id: string;
    reason_code?: string | null;
  }): Promise<ContentUserPreference> {
    if (!PREFERENCE_KINDS.includes(params.kind)) {
      throw new BadRequestException({
        error_code: 'PREFERENCE_KIND_INVALID',
        message: `kind must be one of ${PREFERENCE_KINDS.join(', ')}`,
      });
    }
    if (!PREFERENCE_TARGETS.includes(params.target_type)) {
      throw new BadRequestException({
        error_code: 'PREFERENCE_TARGET_INVALID',
        message: `target_type must be one of ${PREFERENCE_TARGETS.join(', ')}`,
      });
    }
    const vocabulary = REASON_VOCABULARY[params.kind] ?? [];
    if (params.reason_code && !vocabulary.includes(params.reason_code)) {
      throw new BadRequestException({
        error_code: 'PREFERENCE_REASON_INVALID',
        message: vocabulary.length
          ? `reason_code for ${params.kind} must be one of ${vocabulary.join(', ')}`
          : `a ${params.kind} preference carries no reason code`,
      });
    }

    const row = await this.preferences.findOne({
      where: {
        user_id: params.user_id,
        kind: params.kind,
        target_type: params.target_type,
        target_id: params.target_id,
      },
    });

    const saved = await this.preferences.save(
      this.preferences.create({
        ...(row ?? {}),
        user_id: params.user_id,
        kind: params.kind,
        target_type: params.target_type,
        target_id: params.target_id,
        reason_code: params.reason_code ?? row?.reason_code ?? null,
        expires_at:
          params.kind === 'LESS_LIKE' && params.target_type === 'TOPIC'
            ? new Date(Date.now() + NEGATIVE_SIGNAL_TTL_DAYS * 86_400_000)
            : (row?.expires_at ?? null),
      }),
    );
    return saved;
  }

  async clear(params: {
    user_id: string;
    kind: ContentPreferenceKind;
    target_type: ContentPreferenceTarget;
    target_id: string;
  }): Promise<{ removed: number }> {
    const rows = await this.preferences.find({ where: params });
    if (!rows.length) return { removed: 0 };
    await this.preferences.remove(rows);
    return { removed: rows.length };
  }

  /**
   * Saving an article is one write; "less like this" is two, and that second one
   * is what gives the button its meaning. The topics are read from the article
   * itself rather than trusted from the client, so a request cannot cool down a
   * topic by naming one the article is not about.
   */
  async saveArticle(
    userId: string,
    articleId: string,
  ): Promise<ContentUserPreference> {
    await this.assertArticleExists(articleId);
    return this.set({
      user_id: userId,
      kind: 'SAVED',
      target_type: 'ARTICLE',
      target_id: articleId,
    });
  }

  async unsaveArticle(
    userId: string,
    articleId: string,
  ): Promise<{ removed: number }> {
    return this.clear({
      user_id: userId,
      kind: 'SAVED',
      target_type: 'ARTICLE',
      target_id: articleId,
    });
  }

  async hideArticle(
    userId: string,
    articleId: string,
  ): Promise<ContentUserPreference> {
    await this.assertArticleExists(articleId);
    return this.set({
      user_id: userId,
      kind: 'HIDDEN',
      target_type: 'ARTICLE',
      target_id: articleId,
    });
  }

  async lessLikeArticle(params: {
    user_id: string;
    article_id: string;
    reason_code?: string | null;
  }): Promise<{ article: ContentUserPreference; topics: number }> {
    await this.assertArticleExists(params.article_id);
    const article = await this.set({
      user_id: params.user_id,
      kind: 'LESS_LIKE',
      target_type: 'ARTICLE',
      target_id: params.article_id,
      reason_code: params.reason_code ?? null,
    });

    const links = await this.articleTopics.find({
      where: { article_id: params.article_id },
    });
    for (const link of links) {
      await this.set({
        user_id: params.user_id,
        kind: 'LESS_LIKE',
        target_type: 'TOPIC',
        target_id: link.topic_id,
        reason_code: params.reason_code ?? null,
      });
    }
    return { article, topics: links.length };
  }

  async feedback(params: {
    user_id: string;
    article_id: string;
    helpful: boolean;
  }): Promise<ContentUserPreference> {
    await this.assertArticleExists(params.article_id);
    return this.set({
      user_id: params.user_id,
      kind: 'INTERESTED',
      target_type: 'ARTICLE',
      target_id: params.article_id,
      reason_code: params.helpful ? 'helpful' : 'not_helpful',
    });
  }

  /**
   * Everything the reader's own personalisation is built from, in one call.
   *
   * The app shows this list and lets the reader clear an entry; the ranking reads
   * the same rows. That is the point of exposing it — a preference the user can
   * neither see nor undo would be profiling with a label on it.
   */
  async preferencesFor(userId: string): Promise<{
    settings: ContentUserSettings;
    signals: Array<{
      kind: ContentPreferenceKind;
      target_type: string;
      target_id: string;
      reason_code: string | null;
      created_at: Date;
      expires_at: Date | null;
    }>;
    counts: Record<ContentPreferenceKind, number>;
  }> {
    const [settings, rows] = await Promise.all([
      this.settingsFor(userId),
      this.preferences.find({
        where: { user_id: userId },
        order: { created_at: 'DESC' },
        take: 200,
      }),
    ]);
    const counts = {
      SAVED: 0,
      HIDDEN: 0,
      LESS_LIKE: 0,
      INTERESTED: 0,
    } as Record<ContentPreferenceKind, number>;
    for (const row of rows) counts[row.kind] += 1;
    return {
      settings,
      signals: rows.map((row) => ({
        kind: row.kind,
        target_type: row.target_type,
        target_id: row.target_id,
        reason_code: row.reason_code,
        created_at: row.created_at,
        expires_at: row.expires_at,
      })),
      counts,
    };
  }

  async list(
    userId: string,
    kind?: ContentPreferenceKind,
  ): Promise<ContentUserPreference[]> {
    return this.preferences.find({
      where: kind ? { user_id: userId, kind } : { user_id: userId },
      order: { created_at: 'DESC' },
      take: 200,
    });
  }

  /**
   * A saved list the app can actually render.
   *
   * `list` answers preference rows, which is right for the ranking engine and
   * useless for a screen: a row carries a `target_id`, and a reader looks at
   * titles. This hydrates each article row with the four fields a card needs, and
   * leaves `article: null` when the content was archived or deleted underneath the
   * reader — the list still shows that they saved something, and the app can say so
   * instead of dropping the entry without explanation.
   */
  async listWithArticles(
    userId: string,
    kind: ContentPreferenceKind = 'SAVED',
  ): Promise<
    Array<ContentUserPreference & { article: SavedArticleCard | null }>
  > {
    const rows = await this.list(userId, kind);
    const articleIds = rows
      .filter((row) => row.target_type === 'ARTICLE')
      .map((row) => row.target_id);
    if (!articleIds.length)
      return rows.map((row) => ({ ...row, article: null }));

    const articles = await this.articles.find({
      where: { id: In(articleIds) },
    });
    const byId = new Map(articles.map((article) => [article.id, article]));
    return rows.map((row) => {
      const article =
        row.target_type === 'ARTICLE' ? byId.get(row.target_id) : undefined;
      return {
        ...row,
        article: article
          ? {
              id: article.id,
              slug: article.slug,
              title: article.title,
              summary: article.summary,
              cover_url: article.cover_url,
              reading_minutes: article.reading_minutes,
              content_type: article.content_type,
              published_at: article.published_at
                ? new Date(article.published_at).toISOString()
                : null,
            }
          : null,
      };
    });
  }

  /** Ids of articles this reader does not want to see again, for the feed. */
  async blockedArticleIds(userId: string): Promise<string[]> {
    const rows = await this.preferences.find({
      where: [{ user_id: userId, kind: 'HIDDEN' }],
      select: ['target_type', 'target_id'],
    });
    return rows
      .filter((row) => row.target_type === 'ARTICLE')
      .map((row) => row.target_id);
  }

  async settingsFor(userId: string): Promise<ContentUserSettings> {
    const existing = await this.settings.findOne({
      where: { user_id: userId },
    });
    if (existing) return existing;
    return this.settings.save(this.settings.create({ user_id: userId }));
  }

  async updateSettings(
    userId: string,
    patch: Partial<
      Pick<
        ContentUserSettings,
        | 'personalization_enabled'
        | 'per_article_daily_cap'
        | 'daily_impression_cap'
      >
    >,
  ): Promise<ContentUserSettings> {
    const current = await this.settingsFor(userId);
    if (patch.per_article_daily_cap !== undefined) {
      if (patch.per_article_daily_cap < 0 || patch.per_article_daily_cap > 50) {
        throw new BadRequestException('PER_ARTICLE_CAP_OUT_OF_RANGE');
      }
    }
    if (patch.daily_impression_cap !== undefined) {
      if (patch.daily_impression_cap < 1 || patch.daily_impression_cap > 500) {
        throw new BadRequestException('DAILY_IMPRESSION_CAP_OUT_OF_RANGE');
      }
    }
    const next = this.settings.merge(current, {
      ...patch,
      personalization_enabled:
        patch.personalization_enabled ?? current.personalization_enabled,
    });
    return this.settings.save(next);
  }

  private async assertArticleExists(articleId: string): Promise<void> {
    const found = await this.articles.count({ where: { id: In([articleId]) } });
    if (!found) throw new NotFoundException('ARTICLE_NOT_FOUND');
  }
}
