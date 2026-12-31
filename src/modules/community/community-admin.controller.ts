import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../auth/decorators/roles.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { AuthUser } from '../auth/decorators/user.decorator';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { CommunityService } from './services/community.service';
import { CommunityReportService } from './services/community-report.service';
import { CommunityModerationService } from './services/community-moderation.service';
import { CommunityPostService } from './services/community-post.service';
import { CommunityPublishersService } from './services/community-publishers.service';
import { CommunityHashtagsService } from './services/community-hashtags.service';
import { CommunityRankingService } from './services/community-ranking.service';
import { CommunityTopicsService, CreateTopicDto, UpdateTopicDto, MergeTopicsDto } from './services/community-topics.service';
import { CommunityDiscoveryEngineService, DiscoveryConfig } from './services/community-discovery-engine.service';
import { CommunityDiscoveryEventsService } from './services/community-discovery-events.service';
import { CommunitySponsoredService, CreateSponsoredCampaignDto, UpdateSponsoredCampaignDto } from './services/community-sponsored.service';
import { CommunityExploreShelvesService, CreateExploreShelfDto, UpdateExploreShelfDto } from './services/community-explore-shelves.service';
import { CommunityTaxonomyGovernanceService } from './services/community-taxonomy-governance.service';
import { CommunitySearchService, MEDICAL_KNOWLEDGE_BASE } from './services/community-search.service';
import { TopicRelationshipType, ShelfItemType } from './constants/community.constants';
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
    private readonly topicsService: CommunityTopicsService,
    private readonly discoveryEngine: CommunityDiscoveryEngineService,
    private readonly discoveryEvents: CommunityDiscoveryEventsService,
    private readonly sponsoredService: CommunitySponsoredService,
    private readonly shelvesService: CommunityExploreShelvesService,
    private readonly governanceService: CommunityTaxonomyGovernanceService,
    private readonly searchService: CommunitySearchService,
  ) {}

  // ── Universal Health Search Analytics & Governance ──────────────────
  @Get('search/analytics')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async getSearchAnalytics() {
    return this.searchService.getSearchAnalytics();
  }

  @Get('search/synonyms')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async getMedicalKnowledgeSynonyms() {
    return this.searchService.getSearchSynonymsList();
  }

  @Get('search/popular-presets')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async getAdminPopularPresets() {
    return this.searchService.getAdminPopularPresets();
  }

  @Post('search/popular-presets')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async savePopularSearchPreset(@Body() body: { id?: string; query: string; domain_code?: string; tag?: string; is_featured?: boolean }) {
    return this.searchService.savePopularSearchPreset(body);
  }

  @Delete('search/popular-presets/:presetId')
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  async deletePopularSearchPreset(@Param('presetId') presetId: string) {
    return this.searchService.deletePopularSearchPreset(presetId);
  }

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

  @Get('moderation-actions')
  @UseGuards(JwtAccessGuard, RolesGuard, PermissionGuard)
  @Roles('admin', 'super_admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listModerationActions(
    @AuthUser() user: AuthenticatedUser,
    @Query('communityId') communityId?: string,
    @Query('community_id') communityIdSnake?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.moderationService.listActions(user.user_id, {
      communityId: communityId ?? communityIdSnake,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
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

  // ── Topic Taxonomy Governance ──────────────────────────────────────
  @Get('topics')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.read')
  async listAdminTopics(
    @Query('status') status?: any,
    @Query('parent_id') parentId?: string,
    @Query('search') search?: string,
  ) {
    return this.topicsService.listTopics({
      status,
      parent_id: parentId === undefined ? undefined : parentId === 'null' ? null : parentId,
      search,
    });
  }

  @Get('topics/tree')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.read')
  async getAdminTopicTree() {
    return this.topicsService.getTopicTree(true);
  }

  @Get('topics/grouped')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.read')
  async getGroupedTopicsAdmin() {
    return this.topicsService.getTopicsGroupedByUiCategory();
  }

  @Get('topics/:topicId/business-linkages')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.linkages_manage', 'community.topics.read')
  async listTopicBusinessLinkages(@Param('topicId') topicId: string) {
    return this.topicsService.listBusinessLinkages(topicId);
  }

  @Post('topics/:topicId/business-linkages')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.linkages_manage')
  async addTopicBusinessLinkage(
    @Param('topicId') topicId: string,
    @Body() body: any,
  ) {
    return this.topicsService.addBusinessLinkage(topicId, body);
  }

  @Delete('topics/business-linkages/:linkageId')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.linkages_manage')
  async removeTopicBusinessLinkage(@Param('linkageId') linkageId: string) {
    return this.topicsService.removeBusinessLinkage(linkageId);
  }

  @Post('topics')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.create')
  async createTopic(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateTopicDto,
  ) {
    return this.topicsService.createTopic(dto, user.user_id);
  }

  @Patch('topics/:topicId')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.update')
  async updateTopic(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
    @Body() dto: UpdateTopicDto,
  ) {
    return this.topicsService.updateTopic(topicId, dto, user.user_id);
  }

  @Post('topics/:topicId/move')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.move')
  async moveTopic(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
    @Body('parent_id') parentId: string | null,
  ) {
    return this.topicsService.moveTopic(topicId, parentId, user.user_id);
  }

  @Post('topics/merge')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.merge')
  async mergeTopics(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: MergeTopicsDto,
  ) {
    return this.topicsService.mergeTopics(dto, user.user_id);
  }

  @Post('topics/:topicId/archive')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.archive')
  async archiveTopic(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
  ) {
    return this.topicsService.archiveTopic(topicId, user.user_id);
  }

  @Post('topics/:topicId/activate')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.update')
  async activateTopic(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
  ) {
    return this.topicsService.activateTopic(topicId, user.user_id);
  }

  @Get('topics/:topicId/history')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.read')
  async getTopicHistory(@Param('topicId') topicId: string) {
    return this.topicsService.getTopicHistory(topicId);
  }

  // ── Discovery Ranking Engine Governance ─────────────────────────────
  @Get('discovery/config')
  @Roles('admin', 'super_admin')
  @Permissions('community.discovery.config')
  async getDiscoveryConfig() {
    return this.discoveryEngine.getActiveConfig();
  }

  @Get('discovery/config/history')
  @Roles('admin', 'super_admin')
  @Permissions('community.discovery.config')
  async getDiscoveryConfigHistory() {
    return this.discoveryEngine.listConfigHistory();
  }

  @Post('discovery/config')
  @Roles('admin', 'super_admin')
  @Permissions('community.discovery.config')
  async updateDiscoveryConfig(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: Partial<DiscoveryConfig>,
  ) {
    return this.discoveryEngine.updateConfig(dto, user.user_id);
  }

  @Post('discovery/config/simulate')
  @Roles('admin', 'super_admin')
  @Permissions('community.discovery.config')
  async simulateDiscoveryConfig(@Body() candidateDto: Partial<DiscoveryConfig>) {
    const samplePosts: any[] = [
      {
        post_id: 'post-cardio-1',
        title: 'راهنمای بالینی پیشگیری از سکته قلبی در بیماران دیابتی',
        topic_ids: ['top-nutrition-healthy', 'top-med-cardio'],
        primary_topic_id: 'top-med-cardio',
        author_user_id: 'doc-sara',
        author_name: 'دکتر سارا احمدی',
        author_is_verified: true,
        post_type: 'ARTICLE',
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        is_safety_approved: true,
        is_quality_approved: true,
        is_scientific_reviewed: true,
        published_at: new Date(Date.now() - 3600000 * 4),
        views_count: 520,
        likes_count: 85,
        claps_count: 34,
        insights_count: 22,
        hearts_count: 14,
        bookmarks_count: 45,
      },
      {
        post_id: 'post-fitness-2',
        title: 'اصول تمرینات قدرتی و تغذیه ریکاوری عضلانی',
        topic_ids: ['top-fitness-strength', 'top-nutrition-sports'],
        primary_topic_id: 'top-fitness-strength',
        author_user_id: 'doc-reza',
        author_name: 'دکتر رضا مرادی',
        author_is_verified: true,
        post_type: 'ARTICLE',
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        is_safety_approved: true,
        is_quality_approved: true,
        is_scientific_reviewed: false,
        published_at: new Date(Date.now() - 3600000 * 12),
        views_count: 310,
        likes_count: 42,
        claps_count: 12,
        insights_count: 8,
        hearts_count: 5,
        bookmarks_count: 18,
      },
      {
        post_id: 'post-mental-3',
        title: 'تکنیک‌های علمی کاهش اضطراب و بهداشت خواب',
        topic_ids: ['top-mental-sleep', 'top-mental-stress'],
        primary_topic_id: 'top-mental-sleep',
        author_user_id: 'doc-mina',
        author_name: 'دکتر مینا کمالی',
        author_is_verified: true,
        post_type: 'EDUCATIONAL_POST',
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        is_safety_approved: true,
        is_quality_approved: true,
        is_scientific_reviewed: false,
        published_at: new Date(Date.now() - 3600000 * 24),
        views_count: 210,
        likes_count: 30,
        claps_count: 5,
        insights_count: 4,
        hearts_count: 8,
        bookmarks_count: 10,
      },
    ];

    return this.discoveryEngine.simulateConfig(candidateDto, samplePosts);
  }

  @Post('discovery/config/rollback/:version')
  @Roles('admin', 'super_admin')
  @Permissions('community.discovery.config')
  async rollbackDiscoveryConfig(
    @AuthUser() user: AuthenticatedUser,
    @Param('version') version: number,
  ) {
    return this.discoveryEngine.rollbackConfig(Number(version), user.user_id);
  }

  @Get('discovery/analytics')
  @Roles('admin', 'super_admin')
  @Permissions('community.discovery.config')
  async getDiscoveryAnalytics() {
    return this.discoveryEvents.getAnalyticsSummary();
  }

  // ── Sponsored Creative Campaigns & Audience Targeting Governance ───
  @Get('campaigns')
  @Roles('admin', 'super_admin')
  @Permissions('community.campaigns.read', 'community.campaigns.manage')
  async listCampaigns(
    @Query('status') status?: any,
    @Query('search') search?: string,
  ) {
    return this.sponsoredService.listCampaigns({ status, search });
  }

  @Get('campaigns/:campaignId')
  @Roles('admin', 'super_admin')
  @Permissions('community.campaigns.read', 'community.campaigns.manage')
  async getCampaignDetail(@Param('campaignId') campaignId: string) {
    return this.sponsoredService.getCampaignById(campaignId);
  }

  @Post('campaigns')
  @Roles('admin', 'super_admin')
  @Permissions('community.campaigns.manage')
  async createCampaign(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateSponsoredCampaignDto,
  ) {
    return this.sponsoredService.createCampaign(dto, user.user_id);
  }

  @Patch('campaigns/:campaignId')
  @Roles('admin', 'super_admin')
  @Permissions('community.campaigns.manage')
  async updateCampaign(
    @AuthUser() user: AuthenticatedUser,
    @Param('campaignId') campaignId: string,
    @Body() dto: UpdateSponsoredCampaignDto,
  ) {
    return this.sponsoredService.updateCampaign(campaignId, dto, user.user_id);
  }

  @Post('campaigns/:campaignId/pause')
  @Roles('admin', 'super_admin')
  @Permissions('community.campaigns.manage')
  async pauseCampaign(
    @AuthUser() user: AuthenticatedUser,
    @Param('campaignId') campaignId: string,
  ) {
    return this.sponsoredService.pauseCampaign(campaignId, user.user_id);
  }

  @Post('campaigns/:campaignId/resume')
  @Roles('admin', 'super_admin')
  @Permissions('community.campaigns.manage')
  async resumeCampaign(
    @AuthUser() user: AuthenticatedUser,
    @Param('campaignId') campaignId: string,
  ) {
    return this.sponsoredService.resumeCampaign(campaignId, user.user_id);
  }

  @Post('campaigns/:campaignId/archive')
  @Roles('admin', 'super_admin')
  @Permissions('community.campaigns.manage')
  async archiveCampaign(
    @AuthUser() user: AuthenticatedUser,
    @Param('campaignId') campaignId: string,
  ) {
    return this.sponsoredService.archiveCampaign(campaignId, user.user_id);
  }

  @Get('campaigns/:campaignId/analytics')
  @Roles('admin', 'super_admin')
  @Permissions('community.campaigns.analytics', 'community.campaigns.manage')
  async getCampaignAnalytics(@Param('campaignId') campaignId: string) {
    return this.sponsoredService.getCampaignAnalytics(campaignId);
  }

  // ── Explore Shelves & Curated Collections Governance ───────────────
  @Get('shelves')
  @Roles('admin', 'super_admin')
  @Permissions('community.shelves.read', 'community.shelves.manage', 'community.admin')
  async listAdminShelves() {
    return this.shelvesService.listAdminShelves();
  }

  @Post('shelves')
  @Roles('admin', 'super_admin')
  @Permissions('community.shelves.manage', 'community.admin')
  async createShelf(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateExploreShelfDto,
  ) {
    return this.shelvesService.createShelf(dto, user.user_id);
  }

  @Put('shelves/:shelfId')
  @Roles('admin', 'super_admin')
  @Permissions('community.shelves.manage', 'community.admin')
  async updateShelf(
    @AuthUser() user: AuthenticatedUser,
    @Param('shelfId') shelfId: string,
    @Body() dto: UpdateExploreShelfDto,
  ) {
    return this.shelvesService.updateShelf(shelfId, dto, user.user_id);
  }

  @Delete('shelves/:shelfId')
  @UseGuards(JwtAccessGuard, RolesGuard, PermissionGuard)
  @Roles('admin', 'super_admin')
  @Permissions('community.shelves.manage', 'community.admin')
  async deleteShelf(
    @AuthUser() user: AuthenticatedUser,
    @Param('shelfId') shelfId: string,
  ) {
    return this.shelvesService.deleteShelf(shelfId, user.user_id);
  }

  @Post('shelves/reorder')
  @Roles('admin', 'super_admin')
  @Permissions('community.shelves.manage', 'community.admin')
  async reorderShelves(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: { shelf_ids: string[] },
  ) {
    return this.shelvesService.reorderShelves(body.shelf_ids, user.user_id);
  }

  @Post('shelves/:shelfId/items')
  @Roles('admin', 'super_admin')
  @Permissions('community.shelves.manage', 'community.admin')
  async addShelfItem(
    @Param('shelfId') shelfId: string,
    @Body() body: {
      item_type: ShelfItemType;
      item_reference_id?: string;
      custom_title?: string;
      custom_subtitle?: string;
      custom_media_url?: string;
      custom_cta_label?: string;
      custom_cta_url?: string;
      display_order?: number;
    },
  ) {
    return this.shelvesService.addShelfItem(shelfId, body);
  }

  @Delete('shelves/:shelfId/items/:itemId')
  @Roles('admin', 'super_admin')
  @Permissions('community.shelves.manage', 'community.admin')
  async removeShelfItem(
    @Param('shelfId') shelfId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.shelvesService.removeShelfItem(shelfId, itemId);
  }

  // ── Taxonomy History, Audit Logs & Snapshot Versioning ─────────────
  @Get('taxonomy/audit-logs')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.history', 'community.topics.read', 'community.admin')
  async listTaxonomyAuditLogs(@Query('topic_id') topicId?: string) {
    return this.governanceService.listAuditLogs({ topic_id: topicId });
  }

  @Get('taxonomy/versions')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.history', 'community.topics.read', 'community.admin')
  async listTaxonomyVersions() {
    return this.governanceService.listVersions();
  }

  @Post('taxonomy/versions')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.history', 'community.topics.create', 'community.admin')
  async createTaxonomySnapshot(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: { summary: string },
  ) {
    return this.governanceService.createVersionSnapshot(body.summary, user.user_id);
  }

  @Post('taxonomy/versions/:version/restore')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.history', 'community.topics.update', 'community.admin')
  async restoreTaxonomyVersion(
    @AuthUser() user: AuthenticatedUser,
    @Param('version') versionStr: string,
  ) {
    const vNum = parseInt(versionStr, 10);
    return this.governanceService.restoreVersion(vNum, user.user_id);
  }

  // ── Semantic Topic Relationships ──────────────────────────────────
  @Get('topics/:topicId/relationships')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.relations', 'community.topics.read', 'community.admin')
  async listTopicRelationships(@Param('topicId') topicId: string) {
    return this.governanceService.listTopicRelationships(topicId);
  }

  @Post('topics/:topicId/relationships')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.relations', 'community.topics.update', 'community.admin')
  async addTopicRelationship(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') sourceTopicId: string,
    @Body() body: {
      target_topic_id: string;
      relationship_type: TopicRelationshipType;
      strength_score?: number;
      is_bidirectional?: boolean;
      notes?: string;
    },
  ) {
    return this.governanceService.addTopicRelationship(
      sourceTopicId,
      body.target_topic_id,
      body.relationship_type,
      body.strength_score,
      body.is_bidirectional,
      body.notes,
      user.user_id,
    );
  }

  @Delete('topics/relationships/:relId')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.relations', 'community.topics.update', 'community.admin')
  async removeTopicRelationship(
    @AuthUser() user: AuthenticatedUser,
    @Param('relId') relId: string,
  ) {
    return this.governanceService.removeTopicRelationship(relId, user.user_id);
  }

  // ── Bulk Import / Export & Coverage Report ────────────────────────
  @Get('taxonomy/export')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.export_import', 'community.topics.read', 'community.admin')
  async exportTaxonomy() {
    return this.governanceService.exportTaxonomy();
  }

  @Post('taxonomy/import')
  @Roles('admin', 'super_admin')
  @Permissions('community.taxonomy.export_import', 'community.topics.create', 'community.admin')
  async importTaxonomy(
    @AuthUser() user: AuthenticatedUser,
    @Body() payload: any,
  ) {
    return this.governanceService.validateAndImportTaxonomy(payload, user.user_id);
  }

  @Get('taxonomy/coverage')
  @Roles('admin', 'super_admin')
  @Permissions('community.topics.read', 'community.admin')
  async getTopicContentCoverageReport() {
    return this.governanceService.getContentCoverageReport();
  }
}

