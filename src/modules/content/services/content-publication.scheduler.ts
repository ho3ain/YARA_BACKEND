import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';

import { ContentArticle } from '../entities/content-article.entity';
import { ContentArticleStatus } from '../enums/content-status.enum';
import { ContentArticleService } from './content-article.service';
import { ContentCampaignService } from './content-campaign.service';
import { AuditService } from '../../audit/services/audit.service';

/**
 * The publish sweep for scheduled content.
 *
 * It exists because a `SCHEDULED` article that nobody promotes is a promise the
 * admin panel made to an editor. The sweep never writes `status` directly: it asks
 * the same service the API uses, so a schedule whose article stopped passing the
 * quality gate in the meantime (source deleted, product unmapped) is refused
 * rather than squeezed out anyway.
 *
 * Cadence is ten minutes on a staggered second (CRON_SCHEDULES.contentPublish),
 * which works because this app already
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
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(ContentPublicationScheduler.name),
  );

  private readonly logger = new Logger(ContentPublicationScheduler.name);

  constructor(
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    private readonly articleService: ContentArticleService,
    private readonly campaigns: ContentCampaignService,
    private readonly audit: AuditService,
  ) {}

  @Cron(CRON_SCHEDULES.contentPublish)
  async publishDueCron(): Promise<{
    scanned: number;
    published: string[];
    skipped: Array<{ article_id: string; reason: string }>;
  }> {
    return runGuardedCron(
      this.cronFailures,
      'content-publish',
      { scanned: 0, published: [], skipped: [] },
      () => this.publishDue(new Date()),
    );
  }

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
          reason:
            'SCHEDULE_AUTHOR_UNKNOWN: no accountable user for this schedule',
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
        skipped.push({
          article_id: article.id,
          reason: String(message).slice(0, 200),
        });
        this.logger.warn(
          `scheduled article ${article.id} was not published: ${message}`,
        );
      }
    }

    return { scanned: due.length, published, skipped };
  }

  /**
   * The campaign half of the sweep: an open window becomes ACTIVE, a closed one
   * becomes COMPLETED. It calls `ContentCampaignService.changeStatus` - the same
   * gated transition the admin endpoint uses - so a campaign whose audience or
   * content stopped qualifying between scheduling and its start time does not go
   * out. The clock has no privileges the panel does not.
   *
   * Cadence is ten minutes because a campaign window is expressed in hours; the
   * sweep costs one indexed query when nothing is due.
   */
  @Cron(CRON_SCHEDULES.contentCampaigns)
  async activateCampaignsCron(): Promise<{
    activated: string[];
    completed: string[];
    skipped: Array<{ campaign_id: string; slug: string; blockers: string[] }>;
    evaluated_at: string;
  }> {
    return runGuardedCron(
      this.cronFailures,
      'content-campaigns',
      {
        activated: [],
        completed: [],
        skipped: [],
        evaluated_at: new Date().toISOString(),
      },
      () => this.activateCampaigns(new Date()),
    );
  }

  async activateCampaigns(now: Date = new Date()): Promise<{
    activated: string[];
    completed: string[];
    skipped: Array<{ campaign_id: string; slug: string; blockers: string[] }>;
    evaluated_at: string;
  }> {
    const result = await this.campaigns.runActivationSweep(now);
    if (
      result.activated.length ||
      result.completed.length ||
      result.skipped.length
    ) {
      this.logger.log(
        `campaign activation sweep: ${result.activated.length} activated, ${result.completed.length} completed, ${result.skipped.length} skipped`,
      );
    }
    return result;
  }

  /** Manual trigger for `POST /content/admin/campaigns/activation/run`. */
  async runCampaignActivation(actorUserId: string): Promise<{
    activated: string[];
    completed: string[];
    skipped: Array<{ campaign_id: string; slug: string; blockers: string[] }>;
    evaluated_at: string;
    triggered_by: string;
  }> {
    const result = await this.campaigns.runActivationSweep();
    // One audit row per affected campaign. `entity_id` is a uuid column, so
    // the previous single row with entityId 'sweep' could never be written —
    // every manual activation run failed with a 500 after the sweep itself
    // had already run. Per-campaign rows are also what an auditor wants.
    const affected = [
      ...result.activated.map((campaign_id) => ({
        campaign_id,
        outcome: 'activated' as const,
        blockers: [] as string[],
      })),
      ...result.completed.map((campaign_id) => ({
        campaign_id,
        outcome: 'completed' as const,
        blockers: [] as string[],
      })),
      ...result.skipped.map((entry) => ({
        campaign_id: entry.campaign_id,
        outcome: 'skipped' as const,
        blockers: entry.blockers,
      })),
    ];
    for (const entry of affected) {
      await this.audit.log({
        entityType: 'content.campaign',
        entityId: entry.campaign_id,
        action: 'activation_run',
        userId: actorUserId,
        payload: {
          outcome: entry.outcome,
          blockers: entry.blockers,
          evaluated_at: result.evaluated_at,
        },
      });
    }
    return { ...result, triggered_by: actorUserId };
  }
}
