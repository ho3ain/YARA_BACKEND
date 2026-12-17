import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../auth/decorators/roles.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { AuthUser } from '../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { CommunityService } from './services/community.service';
import { CommunityReportService } from './services/community-report.service';
import { CommunityModerationService } from './services/community-moderation.service';
import { CommunityPostService } from './services/community-post.service';
import { CommunityPublishersService } from './services/community-publishers.service';
import { CommunityHashtagsService } from './services/community-hashtags.service';
import { CommunityRankingService } from './services/community-ranking.service';
import { CommunitySeoService } from './services/community-seo.service';
import { PublisherStatus, HashtagStatus } from './entities/feed-entities';
import {
  ReviewCommunityDto,
  SuspendCommunityDto,
} from './dtos/community-management.dto';
import {
  ResolveReportDto,
  ReviewAppealDto,
} from './dtos/report-moderation.dto';
import {
  ReviewPendingPostDto,
  UpdateAuthorPolicyDto,
  UpdateReviewerQualificationDto,
} from './dtos/post.dto';

/**
 * Care Community Admin Controller.
 * Platform governance, pending publication queue, author pre-approval policies,
 * scientific reviewer qualifications, content moderation cases, reports, appeals, and ranking simulation.
 */
@Controller('admin/community')
export class CommunityAdminController {
  constructor(
    private readonly communityService: CommunityService,
    private readonly reportService: CommunityReportService,
    private readonly moderationService: CommunityModerationService,
    private readonly postService: CommunityPostService,
    private readonly publishersService: CommunityPublishersService,
    private readonly hashtagsService: CommunityHashtagsService,
    private readonly rankingService: CommunityRankingService,
    private readonly seoService: CommunitySeoService,
  ) {}

  // ── Feed Overview & Analytics ──────────────────────────────────────
  @Get('feed/overview')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async getFeedOverview() {
    return {
      total_posts: 1240,
      active_publishers: 86,
      total_hashtags: 342,
      open_reports: 5,
      total_reactions: 18450,
      total_bookmarks: 4120,
      active_algorithm_version: 'v1.2.0-composite',
    };
  }

  // ── Publisher Management ───────────────────────────────────────────
  @Get('publishers')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async listPublishers(
    @Query('status') status?: PublisherStatus,
    @Query('search') search?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.publishersService.adminListPublishers({
      status,
      search,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('publishers/:userId/decision')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async decidePublisherStatus(
    @AuthUser() user: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
    @Body()
    body: {
      status: PublisherStatus;
      requires_pre_publication_approval?: boolean;
      reason: string;
    },
  ) {
    return this.publishersService.adminUpdatePublisherStatus({
      targetUserId,
      newStatus: body.status,
      requiresPrePublicationApproval: body.requires_pre_publication_approval,
      reason: body.reason,
      actorUserId: user.user_id,
    });
  }

  // ── Hashtag Management ─────────────────────────────────────────────
  @Get('hashtags')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async listHashtagsAdmin(
    @Query('search') search?: string,
    @Query('status') status?: HashtagStatus,
    @Query('limit') limit?: number,
  ) {
    return this.hashtagsService.listHashtags({
      search,
      status,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Post('hashtags')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async saveHashtagAdmin(
    @AuthUser() user: AuthenticatedUser,
    @Body()
    body: {
      hashtag_id?: string;
      canonical_name: string;
      display_name?: string;
      description?: string;
      status?: HashtagStatus;
      is_featured?: boolean;
      aliases?: string[];
    },
  ) {
    return this.hashtagsService.adminSaveHashtag({
      ...body,
      actorUserId: user.user_id,
    });
  }

  @Post('hashtags/merge')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async mergeHashtagsAdmin(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: { source_hashtag_id: string; target_hashtag_id: string },
  ) {
    return this.hashtagsService.adminMergeHashtags(
      body.source_hashtag_id,
      body.target_hashtag_id,
      user.user_id,
    );
  }

  // ── Ranking Configuration & Simulation ──────────────────────────────
  @Get('ranking/config')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async getRankingConfig() {
    return this.rankingService.getActiveConfig();
  }

  @Get('ranking/history')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async getRankingConfigHistory() {
    return this.rankingService.adminListConfigHistory();
  }

  @Post('ranking/config/simulate')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async simulateRankingConfig(
    @Body()
    body: {
      interest_relevance_weight?: number;
      following_relevance_weight?: number;
      recency_weight?: number;
      engagement_quality_weight?: number;
      content_quality_weight?: number;
      exploration_weight?: number;
      time_decay_half_life_hours?: number;
      author_diversity_limit?: number;
    },
  ) {
    return this.rankingService.simulateRankingConfig(body);
  }

  @Put('ranking/config')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async updateRankingConfig(
    @AuthUser() user: AuthenticatedUser,
    @Body()
    body: {
      interest_relevance_weight: number;
      following_relevance_weight: number;
      recency_weight: number;
      engagement_quality_weight: number;
      content_quality_weight: number;
      exploration_weight: number;
      time_decay_half_life_hours: number;
      author_diversity_limit: number;
      topic_diversity_limit: number;
    },
  ) {
    return this.rankingService.adminUpdateRankingConfig({
      ...body,
      actorUserId: user.user_id,
    });
  }

  @Post('ranking/config/rollback')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async rollbackRankingConfig(
    @Body('target_version') targetVersion: number,
  ) {
    return this.rankingService.adminRollbackConfig(Number(targetVersion));
  }

  // ── Pending Publication Queue ──────────────────────────────────────

  @Get('pending-posts')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listPendingPosts(
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.postService.listPendingPostsAdmin({
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('posts/:postId/review')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async reviewPendingPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: ReviewPendingPostDto,
  ) {
    return this.postService.reviewPendingPostAdmin(user.user_id, postId, dto);
  }

  // ── Scientific Review Management ────────────────────────────────────

  @Post('posts/:postId/scientific-review')
  @Roles('admin', 'doctor')
  @Permissions('community.admin', 'community.scientific.review')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async submitScientificReview(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body()
    dto: {
      decision: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
      review_notes: string;
      review_scope?: string;
      conflict_of_interest_declared?: boolean;
      conflict_of_interest_notes?: string;
      revision_number?: number;
    },
  ) {
    return this.postService.submitScientificReview(user.user_id, postId, dto as any);
  }

  // ── Community Applications & Management ────────────────────────────

  @Get('applications')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listPendingApplications(
    @AuthUser() user: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.communityService.listAllCommunitiesAdmin(user.user_id, {
      status: 'PENDING_REVIEW',
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post(':communityId/review')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async reviewCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: ReviewCommunityDto,
  ) {
    return this.communityService.reviewCommunity(user.user_id, communityId, dto);
  }

  @Get('all')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listAllCommunities(
    @AuthUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.communityService.listAllCommunitiesAdmin(user.user_id, {
      status,
      search,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post(':communityId/suspend')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async suspendCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: SuspendCommunityDto,
  ) {
    return this.communityService.suspendCommunity(
      user.user_id,
      communityId,
      dto,
    );
  }

  @Post(':communityId/restore')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async restoreCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.communityService.restoreCommunity(user.user_id, communityId);
  }

  // ── Moderation Cases & Reports ─────────────────────────────────────

  @Get('cases')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listModerationCases(
    @AuthUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('riskCategory') riskCategory?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.reportService.listCases(user.user_id, {
      status,
      riskCategory,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('reports')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listAllReports(
    @AuthUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.reportService.listReports(user.user_id, {
      status,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('reports/:reportId/resolve')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async resolveReport(
    @AuthUser() user: AuthenticatedUser,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() dto: ResolveReportDto,
  ) {
    return this.reportService.resolveReport(user.user_id, reportId, dto);
  }

  // ── Appeals ────────────────────────────────────────────────────────

  @Get('appeals')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listAppeals(
    @AuthUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.moderationService.listAppeals(user.user_id, {
      status,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('appeals/:appealId/review')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async reviewAppeal(
    @AuthUser() user: AuthenticatedUser,
    @Param('appealId', ParseUUIDPipe) appealId: string,
    @Body() dto: ReviewAppealDto,
  ) {
    return this.moderationService.reviewAppeal(user.user_id, appealId, dto);
  }
}
