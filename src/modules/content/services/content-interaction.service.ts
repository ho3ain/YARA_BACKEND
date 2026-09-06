import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ContentInteraction } from '../entities/content-interaction.entity';
import { ContentArticle } from '../entities/content-article.entity';
import {
  CONTENT_INTERACTION_KINDS,
  ContentInteractionKind,
} from '../enums/content-interaction.enum';

/**
 * Recording what a reader did with content, without letting the table grow
 * without bound or quietly collect clinical detail.
 *
 * Two mechanisms, and they are the point of this service:
 *  - a computed `dedupe_key` with a database unique index behind it, so a client
 *    that retries (or a feed that re-renders) raises a counter instead of adding
 *    a row;
 *  - an input shape with nowhere to put a note. The DTO accepts ids, a kind, a
 *    surface and a reason code, and nothing else — an analytics stream that can
 *    carry free text eventually carries a symptom description in it.
 *
 * A non-admin may only record against a published article, so the table cannot
 * be used to probe what drafts exist.
 */
const STATEFUL_KINDS: ReadonlySet<ContentInteractionKind> = new Set([
  ContentInteractionKind.SAVE,
  ContentInteractionKind.UNSAVE,
  ContentInteractionKind.HELPFUL,
  ContentInteractionKind.NOT_HELPFUL,
  ContentInteractionKind.LESS_LIKE_THIS,
  ContentInteractionKind.JOURNEY_START,
  ContentInteractionKind.JOURNEY_STEP_COMPLETE,
]);

export interface RecordInteractionInput {
  user_id: string;
  role: string;
  kind: ContentInteractionKind;
  article_id?: string | null;
  slot_id?: string | null;
  enrollment_id?: string | null;
  step_id?: string | null;
  surface?: string | null;
  reason_code?: string | null;
  position?: number | null;
}

export interface RecordedInteraction {
  id: string;
  kind: ContentInteractionKind;
  count: number;
  deduplicated: boolean;
}

@Injectable()
export class ContentInteractionService {
  constructor(
    @InjectRepository(ContentInteraction)
    private readonly interactions: Repository<ContentInteraction>,
    @InjectRepository(ContentArticle) private readonly articles: Repository<ContentArticle>,
  ) {}

  static dedupeKey(input: {
    kind: ContentInteractionKind;
    article_id?: string | null;
    slot_id?: string | null;
    step_id?: string | null;
    enrollment_id?: string | null;
  }, when: Date = new Date()): string {
    const target =
      input.step_id ??
      input.article_id ??
      input.slot_id ??
      input.enrollment_id ??
      'none';

    if (STATEFUL_KINDS.has(input.kind)) {
      return `state:${input.kind}:${target}`;
    }
    const day = new Date(when.getTime() - when.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 10);
    return `day:${input.kind}:${target}:${day}`;
  }

  async record(input: RecordInteractionInput): Promise<RecordedInteraction> {
    if (!CONTENT_INTERACTION_KINDS.includes(input.kind)) {
      throw new BadRequestException({
        error_code: 'INTERACTION_KIND_UNKNOWN',
        message: `"${input.kind}" is not an interaction the platform records`,
      });
    }

    if (input.article_id && input.role !== 'admin') {
      const article = await this.articles.findOne({ where: { id: input.article_id } });
      if (!article || article.status !== 'PUBLISHED') {
        throw new BadRequestException({
          error_code: 'ARTICLE_NOT_PUBLISHED',
          message: 'interactions can only be recorded against published content',
        });
      }
    }

    const now = new Date();
    const dedupeKey = ContentInteractionService.dedupeKey(input, now);

    const existing = await this.interactions.findOne({
      where: { user_id: input.user_id, dedupe_key: dedupeKey },
    });
    if (existing) {
      existing.count = Number(existing.count ?? 1) + 1;
      existing.last_occurred_at = now;
      existing.reason_code = input.reason_code ?? existing.reason_code;
      existing.position = input.position ?? existing.position;
      const saved = await this.interactions.save(existing);
      return { id: saved.id, kind: saved.kind, count: Number(saved.count), deduplicated: true };
    }

    const row = this.interactions.create({
      user_id: input.user_id,
      kind: input.kind,
      article_id: input.article_id ?? null,
      slot_id: input.slot_id ?? null,
      enrollment_id: input.enrollment_id ?? null,
      step_id: input.step_id ?? null,
      surface: input.surface ?? null,
      reason_code: input.reason_code ?? null,
      position: input.position ?? null,
      dedupe_key: dedupeKey,
      count: 1,
      occurred_at: now,
    });

    try {
      const saved = await this.interactions.save(row);
      return { id: saved.id, kind: saved.kind, count: 1, deduplicated: false };
    } catch (error) {
      // A concurrent write won the unique index; fold this one into it instead of
      // failing the request, which is what makes retries invisible to the reader.
      if (!/UQ_content_interaction_dedupe|duplicate key/i.test(String((error as Error)?.message))) {
        throw error;
      }
      const winner = await this.interactions.findOne({
        where: { user_id: input.user_id, dedupe_key: dedupeKey },
      });
      if (!winner) throw error;
      winner.count = Number(winner.count ?? 1) + 1;
      winner.last_occurred_at = now;
      const saved = await this.interactions.save(winner);
      return { id: saved.id, kind: saved.kind, count: Number(saved.count), deduplicated: true };
    }
  }

  /** Impressions per article today, for the feed's frequency cap. */
  async impressionsToday(userId: string): Promise<{
    total: number;
    by_article: Map<string, number>;
  }> {
    const rows = await this.interactions.find({
      where: { user_id: userId, kind: ContentInteractionKind.IMPRESSION },
      select: ['article_id', 'count', 'occurred_at'],
      take: 500,
    });
    const by_article = new Map<string, number>();
    let total = 0;
    for (const row of rows) {
      if (!row.article_id) continue;
      if (new Date(row.occurred_at).getTime() < startOfUtcDay(new Date()).getTime()) continue;
      const count = Number(row.count ?? 1);
      total += count;
      by_article.set(row.article_id, (by_article.get(row.article_id) ?? 0) + count);
    }
    return { total, by_article };
  }

  async recordBatch(inputs: RecordInteractionInput[]): Promise<RecordedInteraction[]> {
    const out: RecordedInteraction[] = [];
    for (const input of inputs) {
      out.push(await this.record(input));
    }
    return out;
  }

  /**
   * Which interactions make sense for a reader, given what they already did.
   *
   * The app renders its buttons from this rather than from a hard-coded list, so
   * "save" turns into "saved / unsave" the moment the write lands and a signal
   * that would only restate an existing one disappears. `NONE`-style kinds and
   * editorial-only kinds are not offered to readers at all.
   */
  allowedFor(state: { saved: boolean; less_liked: boolean; helpful: boolean | null }): Array<{
    kind: ContentInteractionKind;
    enabled: boolean;
  }> {
    const offer = (kind: ContentInteractionKind, enabled: boolean) => ({ kind, enabled });
    return [
      offer(ContentInteractionKind.OPEN, true),
      offer(ContentInteractionKind.READ, true),
      offer(ContentInteractionKind.SAVE, !state.saved),
      offer(ContentInteractionKind.UNSAVE, state.saved),
      offer(ContentInteractionKind.HELPFUL, state.helpful !== true),
      offer(ContentInteractionKind.NOT_HELPFUL, state.helpful !== false),
      offer(ContentInteractionKind.LESS_LIKE_THIS, !state.less_liked),
      offer(ContentInteractionKind.PRODUCT_CLICK, true),
      offer(ContentInteractionKind.ACTION_CLICK, true),
      offer(ContentInteractionKind.JOURNEY_START, true),
      offer(ContentInteractionKind.JOURNEY_STEP_COMPLETE, true),
    ];
  }

  /** Admin-facing volume summary. Counts only — never a per-reader listing. */
  async summaryForArticle(articleId: string): Promise<{
    article_id: string;
    by_kind: Array<{ kind: string; events: number; readers_reached: number }>;
  }> {
    const rows = await this.interactions
      .createQueryBuilder('ci')
      .select('ci.kind', 'kind')
      .addSelect('SUM(ci.count)', 'events')
      .addSelect('COUNT(DISTINCT ci.user_id)', 'readers')
      .where('ci.article_id = :articleId', { articleId })
      .groupBy('ci.kind')
      .orderBy('SUM(ci.count)', 'DESC')
      .getRawMany<{ kind: string; events: string; readers: string }>();

    return {
      article_id: articleId,
      by_kind: rows.map((row) => ({
        kind: String(row.kind),
        events: Number(row.events ?? 0),
        readers_reached: Number(row.readers ?? 0),
      })),
    };
  }

}


function startOfUtcDay(when: Date): Date {
  return new Date(
    Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), when.getUTCDate(), 0, 0, 0, 0),
  );
}
