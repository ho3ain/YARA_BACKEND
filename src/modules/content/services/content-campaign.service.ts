import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';

import { ContentCampaign } from '../entities/content-campaign.entity';
import { ContentArticle } from '../entities/content-article.entity';
import { ContentAction } from '../entities/content-action.entity';
import { ContentSegment } from '../entities/content-segment.entity';
import { ContentInteraction } from '../entities/content-interaction.entity';
import {
  canTransitionCampaignStatus,
  CONTENT_CAMPAIGN_CHANNELS,
  CONTENT_CAMPAIGN_TRANSITIONS,
  CONTENT_CAMPAIGN_PLACEMENTS,
  CONTENT_CAMPAIGN_STATUSES,
  ContentCampaignChannel,
  ContentCampaignPlacement,
  ContentCampaignStatus,
} from '../enums/content-campaign.enum';
import { ContentArticleStatus } from '../enums/content-status.enum';
import { ContentActionKind } from '../enums/content-slot.enum';
import { AuditService } from '../../audit/services/audit.service';
import type { EffectiveAudienceRule } from '../rules/audience-rule.composition';
import { ContentAudienceRuleService } from './content-audience-rule.service';
import { ContentInteractionService } from './content-interaction.service';
import {
  AudienceEstimate,
  ContentAudienceEstimateService,
} from './content-audience-estimate.service';

import type { CampaignReaderView } from './content-campaign.types';

/**
 * The campaign foundation: an audience, a piece of content, a placement, a
 * window — and nothing else.
 *
 * Everything a campaign does is expressed as *state* the reader-facing query
 * reads. There is no send: no SMS, no push, no email, no provider, no "delivered
 * to N" field, because nothing here delivered anything to anybody. What the
 * platform can honestly say about a campaign is that it was eligible for a
 * reader at a moment, that the reader saw it, tapped it or dismissed it — all
 * three are rows in `content_interaction`, written through the same idempotent
 * path the article signals use.
 *
 * The audience is the *same* engine content uses: rules are stored against the
 * subject pair (`CAMPAIGN`, id), evaluated by the same evaluator with the same
 * exclusions-first order, and estimated with the same compiled SQL. A campaign
 * therefore cannot have a weaker audience model than an article, which is the
 * usual way a marketing feature rots a personalisation system.
 */
@Injectable()
export class ContentCampaignService {
  private readonly logger = new Logger(ContentCampaignService.name);

  constructor(
    @InjectRepository(ContentCampaign)
    private readonly campaigns: Repository<ContentCampaign>,
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    @InjectRepository(ContentAction)
    private readonly actions: Repository<ContentAction>,
    @InjectRepository(ContentSegment)
    private readonly segments: Repository<ContentSegment>,
    private readonly audienceRules: ContentAudienceRuleService,
    private readonly interactions: ContentInteractionService,
    private readonly estimates: ContentAudienceEstimateService,
    private readonly audit: AuditService,
    private readonly dataSource: DataSource,
  ) {}

  async list(
    params: {
      status?: ContentCampaignStatus;
      placement?: ContentCampaignPlacement;
      page?: number;
      per_page?: number;
    } = {},
  ): Promise<{
    items: ContentCampaign[];
    total: number;
    page: number;
    per_page: number;
  }> {
    const page = Math.max(1, params.page ?? 1);
    const per_page = Math.min(100, Math.max(1, params.per_page ?? 20));
    const where: Record<string, unknown> = {};
    if (params.status) where.status = params.status;
    if (params.placement) where.placement = params.placement;
    const [items, total] = await this.campaigns.findAndCount({
      where: where as never,
      relations: { article: true, segment: true },
      order: { updated_at: 'DESC' },
      skip: (page - 1) * per_page,
      take: per_page,
    });
    return { items, total, page, per_page };
  }

  async findOneOrFail(campaignId: string): Promise<ContentCampaign> {
    const campaign = await this.campaigns.findOne({
      where: { id: campaignId },
      relations: { article: true, segment: true, cta_action: true },
    });
    if (!campaign) throw new NotFoundException('CONTENT_CAMPAIGN_NOT_FOUND');
    return campaign;
  }

  async detail(campaignId: string): Promise<{
    campaign: ContentCampaign;
    audience: EffectiveAudienceRule[];
    estimate: AudienceEstimate | null;
    activation: { ready: boolean; blockers: string[] };
  }> {
    const campaign = await this.findOneOrFail(campaignId);
    const audience = await this.audienceRules.effectiveForCampaign(campaign);
    const estimate = audience.length
      ? await this.estimates.estimateRule({
          op: 'AND',
          children: audience.map((rule) => rule.rule),
        })
      : null;
    const blockers = await this.activationBlockers(campaign);
    return {
      campaign,
      audience,
      estimate,
      // What the panel shows next to the "activate" button: the same list the
      // transition would compute, so the answer cannot disagree with the action.
      activation: { ready: blockers.length === 0, blockers },
    };
  }

  /**
   * Creation is always a DRAFT. "Activate" is a separate decision with a gate, so
   * the payload shape cannot smuggle a campaign live: a body that contains
   * `status` is refused rather than ignored, because silently dropping a field the
   * sender wrote is how an admin panel ends up believing it activated something.
   */

  async create(input: {
    slug: string;
    name: string;
    description?: string | null;
    objective?: string | null;
    placement: ContentCampaignPlacement;
    channel?: ContentCampaignChannel;
    article_id?: string | null;
    segment_id?: string | null;
    cta_action_id?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    timezone?: string | null;
    impression_cap_per_user_daily?: number;
    status?: unknown;
    actor_user_id: string;
  }): Promise<ContentCampaign> {
    if (input.status !== undefined) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_STATUS_ON_CREATE_FORBIDDEN',
        message:
          'a campaign is created as DRAFT; use the status transition endpoint',
      });
    }
    const slug = (input.slug ?? '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,127}$/.test(slug)) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_SLUG_INVALID',
        message:
          'slug must be 3-128 characters of lower-case letters, digits or hyphens',
      });
    }
    if (!CONTENT_CAMPAIGN_PLACEMENTS.includes(input.placement)) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_PLACEMENT_INVALID',
        message: `placement must be one of ${CONTENT_CAMPAIGN_PLACEMENTS.join(', ')}`,
      });
    }
    const channel = input.channel ?? ContentCampaignChannel.IN_APP;
    if (!CONTENT_CAMPAIGN_CHANNELS.includes(channel)) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_CHANNEL_INVALID',
        message: `the only campaign channel the platform can honour today is ${ContentCampaignChannel.IN_APP}`,
      });
    }

    const article = await this.resolveArticle(input.article_id);
    const segment = await this.resolveSegment(input.segment_id);
    const cta = await this.resolveAction(input.cta_action_id);
    const window = normalizeWindow(
      input.start_at,
      input.end_at,
      input.timezone,
    );
    const cap = input.impression_cap_per_user_daily ?? 1;
    if (!Number.isInteger(cap) || cap < 0 || cap > 20) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_IMPRESSION_CAP_INVALID',
        message:
          'impression_cap_per_user_daily must be an integer between 0 (no limit) and 20',
      });
    }

    const clash = await this.campaigns.findOne({ where: { slug } });
    if (clash) {
      throw new ConflictException({
        error_code: 'CAMPAIGN_SLUG_TAKEN',
        message: `a campaign with slug "${slug}" already exists`,
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ContentCampaign);
      const saved = await repo.save(
        repo.create({
          slug,
          name: (input.name ?? '').trim(),
          description: input.description?.trim() || null,
          objective: input.objective?.trim() || null,
          placement: input.placement,
          channel,
          status: ContentCampaignStatus.DRAFT,
          article_id: article?.id ?? null,
          segment_id: segment?.id ?? null,
          cta_action_id: cta?.id ?? null,
          start_at: window.start_at,
          end_at: window.end_at,
          timezone: window.timezone,
          impression_cap_per_user_daily: cap,
          created_by_user_id: input.actor_user_id,
        }),
      );
      await this.audit.log({
        entityType: 'content.campaign',
        entityId: saved.id,
        action: 'create',
        userId: input.actor_user_id,
        payload: {
          slug: saved.slug,
          placement: saved.placement,
          channel: saved.channel,
          article_id: saved.article_id,
          segment_id: saved.segment_id,
          window: { start: saved.start_at, end: saved.end_at },
        },
      });
      return saved;
    });
  }

  async update(
    campaignId: string,
    input: {
      name?: string;
      description?: string | null;
      objective?: string | null;
      placement?: ContentCampaignPlacement;
      article_id?: string | null;
      segment_id?: string | null;
      cta_action_id?: string | null;
      impression_cap_per_user_daily?: number;
      status?: unknown;
      actor_user_id: string;
    },
  ): Promise<ContentCampaign> {
    if (input.status !== undefined) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_STATUS_IMMUTABLE_VIA_UPDATE',
        message:
          'use POST /content/admin/campaigns/:id/status; a campaign cannot be activated by editing it',
      });
    }
    const campaign = await this.findOneOrFail(campaignId);
    if (
      campaign.status === ContentCampaignStatus.COMPLETED ||
      campaign.status === ContentCampaignStatus.CANCELED
    ) {
      throw new ConflictException({
        error_code: 'CAMPAIGN_TERMINAL_READONLY',
        message: `a ${campaign.status} campaign is a record, not a draft`,
      });
    }

    const article =
      input.article_id === undefined
        ? campaign.article
        : await this.resolveArticle(input.article_id);
    const segment =
      input.segment_id === undefined
        ? campaign.segment
        : await this.resolveSegment(input.segment_id);
    const cta =
      input.cta_action_id === undefined
        ? campaign.cta_action
        : await this.resolveAction(input.cta_action_id);

    if (
      input.placement !== undefined &&
      !CONTENT_CAMPAIGN_PLACEMENTS.includes(input.placement)
    ) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_PLACEMENT_INVALID',
        message: 'unknown placement',
      });
    }
    if (
      input.impression_cap_per_user_daily !== undefined &&
      (!Number.isInteger(input.impression_cap_per_user_daily) ||
        input.impression_cap_per_user_daily < 0 ||
        input.impression_cap_per_user_daily > 20)
    ) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_IMPRESSION_CAP_INVALID',
        message: 'must be 0-20',
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ContentCampaign);
      const saved = await repo.save(
        repo.merge(campaign, {
          name: input.name?.trim() ?? campaign.name,
          description:
            input.description === undefined
              ? campaign.description
              : input.description?.trim() || null,
          objective:
            input.objective === undefined
              ? campaign.objective
              : input.objective?.trim() || null,
          placement: input.placement ?? campaign.placement,
          article_id: article?.id ?? null,
          segment_id: segment?.id ?? null,
          cta_action_id: cta?.id ?? null,
          impression_cap_per_user_daily:
            input.impression_cap_per_user_daily ??
            campaign.impression_cap_per_user_daily,
          revision: campaign.revision + 1,
        }),
      );
      await this.audit.log({
        entityType: 'content.campaign',
        entityId: saved.id,
        action: 'update',
        userId: input.actor_user_id,
        payload: {
          revision: saved.revision,
          placement: saved.placement,
          status: saved.status,
        },
      });
      return saved;
    });
  }

  async schedule(
    campaignId: string,
    input: {
      start_at?: string | null;
      end_at?: string | null;
      timezone?: string | null;
      actor_user_id: string;
    },
  ): Promise<ContentCampaign> {
    const campaign = await this.findOneOrFail(campaignId);
    const window = normalizeWindow(
      input.start_at === undefined ? campaign.start_at : input.start_at,
      input.end_at === undefined ? campaign.end_at : input.end_at,
      input.timezone ?? campaign.timezone,
    );
    if (
      window.start_at &&
      window.end_at &&
      new Date(window.end_at) <= new Date(window.start_at)
    ) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_WINDOW_INVALID',
        message: 'end_at must be after start_at',
      });
    }
    if (
      campaign.status === ContentCampaignStatus.ACTIVE &&
      window.start_at &&
      new Date(window.start_at) > new Date()
    ) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_WINDOW_LOCKED_WHILE_ACTIVE',
        message: 'pause the campaign before moving its window into the future',
      });
    }
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ContentCampaign);
      const saved = await repo.save(
        repo.merge(campaign, {
          start_at: window.start_at,
          end_at: window.end_at,
          timezone: window.timezone,
          scheduled_by_user_id: input.actor_user_id,
        }),
      );
      await this.audit.log({
        entityType: 'content.campaign',
        entityId: saved.id,
        action: 'schedule',
        userId: input.actor_user_id,
        payload: {
          start_at: saved.start_at,
          end_at: saved.end_at,
          timezone: saved.timezone,
        },
      });
      return saved;
    });
  }

  async changeStatus(
    campaignId: string,
    to: ContentCampaignStatus,
    actorUserId: string,
    note?: string | null,
    now: Date = new Date(),
  ): Promise<ContentCampaign> {
    if (!CONTENT_CAMPAIGN_STATUSES.includes(to)) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_STATUS_INVALID',
        message: `status must be one of ${CONTENT_CAMPAIGN_STATUSES.join(', ')}`,
      });
    }
    const campaign = await this.findOneOrFail(campaignId);
    if (campaign.status === to) {
      throw new ConflictException({
        error_code: 'CAMPAIGN_STATUS_UNCHANGED',
        message: `the campaign is already ${to}`,
      });
    }
    if (!canTransitionCampaignStatus(campaign.status, to)) {
      throw new ConflictException({
        error_code: 'CAMPAIGN_TRANSITION_FORBIDDEN',
        message: `a campaign cannot move from ${campaign.status} to ${to}`,
        details: {
          allowed: [...CONTENT_CAMPAIGN_TRANSITIONS[campaign.status]],
        },
      });
    }

    if (
      to === ContentCampaignStatus.READY ||
      to === ContentCampaignStatus.SCHEDULED ||
      to === ContentCampaignStatus.ACTIVE
    ) {
      const blockers = await this.activationBlockers(campaign, now);
      if (blockers.length) {
        throw new ConflictException({
          error_code: 'CAMPAIGN_ACTIVATION_BLOCKED',
          message: 'the campaign is not ready to be shown to readers',
          details: blockers,
        });
      }
    }
    if (to === ContentCampaignStatus.SCHEDULED) {
      if (!campaign.start_at) {
        throw new BadRequestException({
          error_code: 'CAMPAIGN_START_REQUIRED',
          message: 'a campaign needs a start time before it can be scheduled',
        });
      }
      if (!actorUserId) {
        throw new BadRequestException({
          error_code: 'CAMPAIGN_SCHEDULER_UNKNOWN',
          message: 'a scheduled campaign must record who scheduled it',
        });
      }
    }

    const stamp: Partial<ContentCampaign> =
      to === ContentCampaignStatus.ACTIVE
        ? {
            activated_at: now,
            activated_by_user_id: actorUserId,
            paused_at: null,
          }
        : to === ContentCampaignStatus.PAUSED
          ? { paused_at: now }
          : to === ContentCampaignStatus.COMPLETED
            ? { completed_at: now }
            : to === ContentCampaignStatus.CANCELED
              ? { canceled_at: now }
              : {};

    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ContentCampaign);
      const saved = await repo.save(
        repo.merge(campaign, {
          status: to,
          status_note: note?.trim() || null,
          scheduled_by_user_id:
            to === ContentCampaignStatus.SCHEDULED
              ? actorUserId
              : campaign.scheduled_by_user_id,
          ...stamp,
        }),
      );
      await this.audit.log({
        entityType: 'content.campaign',
        entityId: saved.id,
        action: `status:${to}`,
        userId: actorUserId,
        payload: {
          from: campaign.status,
          to,
          note: note?.trim() || null,
          placement: saved.placement,
          article_id: saved.article_id,
          segment_id: saved.segment_id,
        },
      });
      return saved;
    });
  }

  async runActivationSweep(now: Date = new Date()): Promise<{
    activated: string[];
    completed: string[];
    skipped: Array<{ campaign_id: string; slug: string; blockers: string[] }>;
    evaluated_at: string;
  }> {
    const due = await this.campaigns.find({
      where: [
        { status: ContentCampaignStatus.SCHEDULED },
        { status: ContentCampaignStatus.ACTIVE },
      ],
      relations: { article: true, segment: true, cta_action: true },
    });

    const activated: string[] = [];
    const completed: string[] = [];
    const skipped: Array<{
      campaign_id: string;
      slug: string;
      blockers: string[];
    }> = [];

    for (const campaign of due) {
      if (
        campaign.status === ContentCampaignStatus.SCHEDULED &&
        campaign.start_at &&
        new Date(campaign.start_at) <= now
      ) {
        const blockers = await this.activationBlockers(campaign, now);
        if (blockers.length) {
          skipped.push({
            campaign_id: campaign.id,
            slug: campaign.slug,
            blockers,
          });
          this.logger.warn(
            JSON.stringify({
              event: 'content.campaign.activation_skipped',
              campaign_id: campaign.id,
              blockers,
            }),
          );
          continue;
        }
        await this.changeStatus(
          campaign.id,
          ContentCampaignStatus.ACTIVE,
          campaign.scheduled_by_user_id ?? 'scheduler',
          'activation sweep',
          now,
        );
        activated.push(campaign.id);
        continue;
      }

      if (
        campaign.status === ContentCampaignStatus.ACTIVE &&
        campaign.end_at &&
        new Date(campaign.end_at) <= now
      ) {
        await this.changeStatus(
          campaign.id,
          ContentCampaignStatus.COMPLETED,
          campaign.activated_by_user_id ?? 'scheduler',
          'window closed',
          now,
        );
        completed.push(campaign.id);
      }
    }

    return { activated, completed, skipped, evaluated_at: now.toISOString() };
  }

  /** How many readers the campaign audience would admit, counted by the database. */
  async estimate(campaignId: string): Promise<{
    campaign_id: string;
    rules: Array<{
      rule_id: string;
      name: string;
      effect: string;
      estimate: AudienceEstimate;
    }>;
    combined: AudienceEstimate | null;
  }> {
    const campaign = await this.findOneOrFail(campaignId);
    const own = await this.audienceRules.listForSubject('CAMPAIGN', campaignId);
    const perRule = await Promise.all(
      own
        .filter((row) => row.enabled)
        .map(async (row) => ({
          rule_id: row.id,
          name: row.name,
          effect: row.effect,
          estimate: await this.estimates.estimateForRuleRow(row),
        })),
    );
    const audience = await this.audienceRules.effectiveForCampaign(campaign);
    const includes = audience.filter((rule) => rule.effect === 'INCLUDE');
    const combined = includes.length
      ? await this.estimates.estimateRule({
          op: 'OR',
          children: includes.map((rule) => rule.rule),
        })
      : null;
    return { campaign_id: campaignId, rules: perRule, combined };
  }

  /** The admin view of what a campaign achieved: counted, never claimed. */
  async analytics(campaignId: string): Promise<{
    campaign_id: string;
    status: ContentCampaignStatus;
    window: { start_at: Date | null; end_at: Date | null; timezone: string };
    telemetry: Awaited<
      ReturnType<ContentInteractionService['summaryForCampaign']>
    >;
    audience: Awaited<ReturnType<ContentCampaignService['estimate']>>;
  }> {
    const campaign = await this.findOneOrFail(campaignId);
    const [telemetry, audience] = await Promise.all([
      this.interactions.summaryForCampaign(campaignId),
      this.estimate(campaignId),
    ]);
    return {
      campaign_id: campaignId,
      status: campaign.status,
      window: {
        start_at: campaign.start_at,
        end_at: campaign.end_at,
        timezone: campaign.timezone,
      },
      telemetry,
      audience,
    };
  }

  /**
   * The activation gate. Every blocker is something a reader would feel: an
   * audience nobody reviewed, content that is not published, a window that has
   * already closed, an objective nobody wrote down, or a CTA that would dead-end.
   */
  private async activationBlockers(
    campaign: ContentCampaign,
    now: Date = new Date(),
  ): Promise<string[]> {
    const blockers: string[] = [];
    const audience = await this.audienceRules.effectiveForCampaign(campaign);
    if (!audience.length) blockers.push('CAMPAIGN_AUDIENCE_UNDEFINED');
    if (!audience.some((rule) => rule.effect === 'INCLUDE'))
      blockers.push('CAMPAIGN_AUDIENCE_INCLUDE_MISSING');
    if (!campaign.objective || !campaign.objective.trim())
      blockers.push('CAMPAIGN_OBJECTIVE_REQUIRED');

    if (campaign.article_id) {
      const article =
        campaign.article ??
        (await this.articles.findOne({ where: { id: campaign.article_id } }));
      if (!article) blockers.push('CAMPAIGN_CONTENT_MISSING');
      else if (article.status !== ContentArticleStatus.PUBLISHED)
        blockers.push('CAMPAIGN_CONTENT_UNPUBLISHED');
      else if (article.published_at && new Date(article.published_at) > now)
        blockers.push('CAMPAIGN_CONTENT_NOT_YET_PUBLISHED');
    } else {
      // A campaign without content is a banner that leads nowhere: it used to pass
      // this gate, because the check only looked at the article *behind* the link and
      // never at whether there was one. A reader would have been shown a card that
      // opens nothing, and the operator would have been told the campaign was live.
      blockers.push('CAMPAIGN_CONTENT_MISSING');
    }

    if (!campaign.start_at && !campaign.end_at)
      blockers.push('CAMPAIGN_WINDOW_MISSING');
    if (campaign.end_at && new Date(campaign.end_at) <= now)
      blockers.push('CAMPAIGN_WINDOW_EXPIRED');
    if (!CONTENT_CAMPAIGN_CHANNELS.includes(campaign.channel))
      blockers.push('CAMPAIGN_CHANNEL_UNLAUNCHABLE');

    const cta =
      campaign.cta_action ??
      (campaign.cta_action_id
        ? await this.actions.findOne({ where: { id: campaign.cta_action_id } })
        : null);
    if (cta && cta.kind === ContentActionKind.PRODUCT)
      blockers.push('CAMPAIGN_PRODUCT_CTA_NOT_SUPPORTED');
    if (cta && !cta.enabled) blockers.push('CAMPAIGN_CTA_DISABLED');
    if (campaign.cta_action_id && !cta) blockers.push('CAMPAIGN_CTA_MISSING');

    return blockers;
  }

  /**
   * The only way a campaign changes state, from the admin endpoint and from the
   * scheduler alike. Sensitive, so it is gate-checked, authorised upstream by
   * role, audited and transactional.
   */

  private async resolveArticle(
    articleId?: string | null,
  ): Promise<ContentArticle | null> {
    if (!articleId) return null;
    const article = await this.articles.findOne({ where: { id: articleId } });
    if (!article) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_ARTICLE_NOT_FOUND',
        message:
          'no content article with that id exists to point a campaign at',
      });
    }
    return article;
  }

  private async resolveSegment(
    segmentId?: string | null,
  ): Promise<ContentSegment | null> {
    if (!segmentId) return null;
    const segment = await this.segments.findOne({ where: { id: segmentId } });
    if (!segment) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_SEGMENT_NOT_FOUND',
        message: 'no saved segment with that id exists',
      });
    }
    return segment;
  }

  private async resolveAction(
    actionId?: string | null,
  ): Promise<ContentAction | null> {
    if (!actionId) return null;
    const action = await this.actions.findOne({ where: { id: actionId } });
    if (!action) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_CTA_NOT_FOUND',
        message: 'no action with that id exists to use as the campaign CTA',
      });
    }
    return action;
  }
}

function normalizeWindow(
  start_at?: string | Date | null,
  end_at?: string | Date | null,
  timezone?: string | null,
): { start_at: Date | null; end_at: Date | null; timezone: string } {
  const parse = (value?: string | Date | null) => {
    if (!value) return null;
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_TIMESTAMP_INVALID',
        message: 'start_at and end_at must be ISO-8601 timestamps',
      });
    }
    return parsed;
  };
  return {
    start_at: parse(start_at),
    end_at: parse(end_at),
    timezone: (timezone ?? 'Asia/Tehran').trim(),
  };
}
