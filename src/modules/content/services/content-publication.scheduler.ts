import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';

import { ContentArticle } from '../entities/content-article.entity';
import { ContentArticleStatus } from '../enums/content-status.enum';
import { ContentArticleService } from './content-article.service';

/**
 * The publish sweep for scheduled content.
 *
 * It exists because a `SCHEDULED` article that nobody promotes is a promise the
 * admin panel made to an editor. The sweep never writes `status` directly: it asks
 * the same service the API uses, so a schedule whose article stopped passing the
 * quality gate in the meantime (source deleted, product unmapped) is refused
 * rather than squeezed out anyway.
 *
 * Cadence is `@Cron(EVERY_10_MINUTES)`, which works because this app already
 * registers `ScheduleModule.forRoot()`; the same method is also exposed as
 * `POST /content/admin/publications/run` so `scripts/cron.sh` and a test can force
 * a run on demand instead of waiting for the clock. A run with no due rows costs
 * one indexed query. Each promoted article is audited as the schedule's author:
 * the person who set the time is the accountable identity for an automatic
 * publish, and an article scheduled before that column existed is left for a
 * human rather than attributed to an invented system user.
 */
@Injectable()
export class ContentPublicationScheduler {
  private readonly logger = new Logger(ContentPublicationScheduler.name);

  constructor(
    @InjectRepository(ContentArticle) private readonly articles: Repository<ContentArticle>,
    private readonly articleService: ContentArticleService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async publishDue(now: Date = new Date()): Promise<{
    scanned: number;
    published: string[];
    skipped: Array<{ article_id: string; reason: string }>;
  }> {
    const due = await this.articles.find({
      where: {
        status: ContentArticleStatus.SCHEDULED,
        scheduled_at: LessThanOrEqual(now),
      },
      take: 50,
      order: { scheduled_at: 'ASC' },
    });

    const published: string[] = [];
    const skipped: Array<{ article_id: string; reason: string }> = [];

    for (const article of due) {
      if (!article.scheduled_by_user_id) {
        skipped.push({
          article_id: article.id,
          reason: 'SCHEDULE_AUTHOR_UNKNOWN: no accountable user for this schedule',
        });
        continue;
      }
      try {
        await this.articleService.changeStatus({
          article_id: article.id,
          to: ContentArticleStatus.PUBLISHED,
          actor_user_id: article.scheduled_by_user_id,
          note: 'published by the schedule sweep',
        });
        published.push(article.id);
      } catch (error) {
        // A gate failure is normal here (an editor may have removed a source
        // after scheduling); it is recorded and left for review, never retried
        // into a silent loop.
        const message = (error as Error)?.message ?? 'PUBLISH_REFUSED';
        skipped.push({ article_id: article.id, reason: String(message).slice(0, 200) });
        this.logger.warn(`scheduled article ${article.id} was not published: ${message}`);
      }
    }

    return { scanned: due.length, published, skipped };
  }
}
