import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { ContentCampaign } from '../entities/content-campaign.entity';
import {
  CONTENT_CAMPAIGN_LIVE_STATUSES,
  ContentCampaignStatus,
} from '../enums/content-campaign.enum';
import { ContentInteractionKind } from '../enums/content-interaction.enum';
import { CAMPAIGN_INTERACTION_KINDS } from '../enums/content-interaction.enum';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import { composeAudienceRules } from '../rules/audience-rule.composition';
import { ContentAudienceRuleService } from './content-audience-rule.service';
import { ContentAudienceSubjectService } from './content-audience-subject.service';
import { ContentEligibilityService } from './content-eligibility.service';
import { ContentInteractionService } from './content-interaction.service';
import { ContentSlotService } from './content-slot.service';
import type { CampaignReaderView } from './content-campaign.types';

/**
 * The reader-facing half of the campaign foundation: what may be shown right
 * now, what a given reader would see, and the three facts the platform may record.
 *
 * Split from the admin service because a class that both publishes campaigns and
 * serves them cannot be tested in isolation — and they share one thing absolutely:
 * the audience decision. `forReader`, the admin preview and the feed's campaign
 * decoration all call `ContentEligibilityService` with the same composed rule
 * list, so "what the preview showed" and "what the reader got" cannot drift
 * apart, which is the usual way a preview tool becomes a lie.
 *
 * Telemetry goes through `ContentInteractionService` — the same idempotent,
 * per-day-deduplicated path an article save uses — so there is exactly one place
 * that decides what a duplicate means.
 */
@Injectable()
export class ContentCampaignReaderService {
  private readonly logger = new Logger(ContentCampaignReaderService.name);

  constructor(
    @InjectRepository(ContentCampaign)
    private readonly campaigns: Repository<ContentCampaign>,
    private readonly audienceRules: ContentAudienceRuleService,
    private readonly eligibility: ContentEligibilityService,
    private readonly subjects: ContentAudienceSubjectService,
    private readonly slots: ContentSlotService,
    private readonly interactions: ContentInteractionService,
  ) {}

  /**
   * What a reader may be shown, right now. Same order of reasoning as the feed:
   * state and window first, then audience eligibility with exclusions winning,
   * then the reader's own suppression signals, then the per-user frequency cap.
   *
   * A campaign is a pointer, never an override: if it points at an article whose
   * own audience rules exclude this reader, the campaign is skipped. There is no
   * "campaigns win" rule, because that would be a marketing exception to a
   * safety exclusion, and the whole reason an exclusion exists is that nothing
   * outweighs it.
   */
  async forReader(params: {
    user_id: string;
    as_user_id?: string | null;
    limit?: number;
    now?: Date;
  }): Promise<{
    items: CampaignReaderView[];
    generated_at: string;
    candidate_count: number;
  }> {
    const now = params.now ?? new Date();
    const readerId = params.as_user_id ?? params.user_id;
    const limit = Math.min(10, Math.max(1, params.limit ?? 5));

    const live = await this.campaigns.find({
      where: { status: In([...CONTENT_CAMPAIGN_LIVE_STATUSES]) },
      relations: { article: true, segment: true, cta_action: true },
      order: { activated_at: 'DESC', created_at: 'DESC' },
      take: 50,
    });
    const inWindow = live.filter(
      (campaign) =>
        (!campaign.start_at || new Date(campaign.start_at) <= now) &&
        (!campaign.end_at || new Date(campaign.end_at) > now),
    );
    if (!inWindow.length) {
      return { items: [], generated_at: now.toISOString(), candidate_count: 0 };
    }

    const [subject, rulesByCampaign, dismissed, impressions] =
      await Promise.all([
        this.subjects.build(readerId),
        this.audienceRules.listForSubjects(
          'CAMPAIGN',
          inWindow.map((campaign) => campaign.id),
        ),
        this.interactions.dismissedCampaignIds(readerId),
        this.interactions.campaignImpressionsToday(readerId),
      ]);

    const items: CampaignReaderView[] = [];
    for (const campaign of inWindow) {
      if (dismissed.has(campaign.id)) continue;

      const audience = composeAudienceRules({
        own: rulesByCampaign.get(campaign.id) ?? [],
        segment: campaign.segment,
        origin: 'CAMPAIGN',
      });
      if (!audience.length) {
        // No audience at all means "everyone", which is not a decision anyone
        // reviewed. Activation forbids it, so arriving here means the rules were
        // deleted while the campaign was live — fail closed for the reader.
        this.logger.warn(
          JSON.stringify({
            event: 'content.campaign.audience_lost',
            campaign_id: campaign.id,
          }),
        );
        continue;
      }
      const decision = this.eligibility.evaluate(subject, audience, now);
      if (!decision.eligible) continue;

      if (campaign.article) {
        const articleAudience = await this.audienceRules.effectiveForArticle(
          campaign.article,
        );
        if (
          articleAudience.length &&
          !this.eligibility.evaluate(subject, articleAudience, now).eligible
        ) {
          continue;
        }
      }

      const cap = campaign.impression_cap_per_user_daily;
      const shownToday = impressions.get(campaign.id) ?? 0;
      if (cap > 0 && shownToday >= cap) continue;

      items.push(
        this.view(
          campaign,
          subject,
          decision.reason_codes,
          decision.matched_rule_ids,
          shownToday,
        ),
      );
      if (items.length >= limit) break;
    }

    return {
      items,
      generated_at: now.toISOString(),
      candidate_count: inWindow.length,
    };
  }

  /**
   * An admin's "what would this reader see" for one campaign. It runs the same
   * decision as `forReader` for that campaign and returns the verdict plus rule
   * ids — never a list of readers, and never a second renderer whose answer could
   * differ from what the app is served.
   */
  async previewForUser(
    campaignId: string,
    targetUserId: string,
    now: Date = new Date(),
  ): Promise<{
    campaign_id: string;
    visible: boolean;
    blockers: string[];
    reason_codes: ContentReasonCode[];
    matched_rule_ids: string[];
    excluded_by: Array<{ rule_id: string; reason: string | null }>;
    evaluated_at: string;
  }> {
    const campaign = await this.findOne(campaignId);
    const blockers: string[] = [];
    if (campaign.status !== ContentCampaignStatus.ACTIVE)
      blockers.push(`STATUS_${campaign.status}`);
    if (campaign.start_at && new Date(campaign.start_at) > now)
      blockers.push('WINDOW_NOT_STARTED');
    if (campaign.end_at && new Date(campaign.end_at) <= now)
      blockers.push('WINDOW_EXPIRED');

    const audience = await this.audienceRules.effectiveForCampaign(campaign);
    if (!audience.length) blockers.push('AUDIENCE_UNDEFINED');
    if (blockers.length) {
      return {
        campaign_id: campaignId,
        visible: false,
        blockers,
        reason_codes: [],
        matched_rule_ids: [],
        excluded_by: [],
        evaluated_at: now.toISOString(),
      };
    }

    const subject = await this.subjects.build(targetUserId);
    const decision = this.eligibility.evaluate(subject, audience, now);
    if (
      (await this.interactions.dismissedCampaignIds(targetUserId)).has(
        campaignId,
      )
    ) {
      blockers.push('READER_DISMISSED');
    }

    return {
      campaign_id: campaignId,
      visible: decision.eligible && blockers.length === 0,
      blockers,
      reason_codes: decision.reason_codes,
      matched_rule_ids: decision.matched_rule_ids,
      excluded_by: decision.excluded_by,
      evaluated_at: now.toISOString(),
    };
  }

  /**
   * The only campaign writes a client may make. Impression and click are counted
   * per day and fold into one row on retry; a dismissal is a state, so saying it
   * twice changes nothing — which is what makes a flaky network invisible to the
   * reader and to the frequency cap.
   */
  async recordInteraction(
    campaignId: string,
    kind: ContentInteractionKind,
    userId: string,
    surface: string | null,
  ): Promise<{ recorded: true; deduplicated: boolean; count: number }> {
    if (!CAMPAIGN_INTERACTION_KINDS.includes(kind)) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_INTERACTION_KIND_INVALID',
        message:
          'a campaign accepts CAMPAIGN_IMPRESSION, CAMPAIGN_CLICK or CAMPAIGN_DISMISS',
      });
    }
    const campaign = await this.findOne(campaignId);
    const recorded = await this.interactions.record({
      user_id: userId,
      role: 'reader',
      kind,
      campaign_id: campaign.id,
      article_id: campaign.article_id,
      surface,
    });
    return {
      recorded: true,
      deduplicated: recorded.deduplicated,
      count: recorded.count,
    };
  }

  private async findOne(campaignId: string): Promise<ContentCampaign> {
    const campaign = await this.campaigns.findOne({
      where: { id: campaignId },
      relations: { article: true, segment: true, cta_action: true },
    });
    if (!campaign) throw new NotFoundException('CONTENT_CAMPAIGN_NOT_FOUND');
    return campaign;
  }

  private view(
    campaign: ContentCampaign,
    subject: Parameters<ContentSlotService['resolveActionForReader']>[1],
    reason_codes: ContentReasonCode[],
    matched_rule_ids: string[],
    impressions_today: number,
  ): CampaignReaderView {
    return {
      campaign_id: campaign.id,
      slug: campaign.slug,
      name: campaign.name,
      placement: campaign.placement,
      reason_codes: [
        ContentReasonCode.CAMPAIGN_RELEVANT,
        ...reason_codes,
      ].filter((code, index, list) => list.indexOf(code) === index),
      content: campaign.article
        ? {
            article_id: campaign.article.id,
            slug: campaign.article.slug,
            title: campaign.article.title,
            summary: campaign.article.summary,
            cover_url: campaign.article.cover_url,
            content_type: campaign.article.content_type,
            reading_minutes: campaign.article.reading_minutes,
          }
        : null,
      cta: campaign.cta_action
        ? this.slots.resolveActionForReader(campaign.cta_action, subject)
        : null,
      matched_rule_ids,
      metadata: {
        activated_at: campaign.activated_at
          ? new Date(campaign.activated_at).toISOString()
          : null,
        ends_at: campaign.end_at
          ? new Date(campaign.end_at).toISOString()
          : null,
        impressions_today,
        impression_cap_per_user_daily: campaign.impression_cap_per_user_daily,
      },
    };
  }
}
