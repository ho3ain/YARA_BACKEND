import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { CommunityService } from './services/community.service';
import { CommunityMembershipService } from './services/community-membership.service';
import { ProviderFollowService } from './services/provider-follow.service';
import { CommunityPostService } from './services/community-post.service';
import { CommunityCommentService } from './services/community-comment.service';
import { CommunityReportService } from './services/community-report.service';
import { CommunityModerationService } from './services/community-moderation.service';
import { CommunityNotificationService } from './services/community-notification.service';
import { SeoAnalysisService } from './services/seo-analysis.service';
import { ReadabilityService } from './services/readability.service';
import { MedicalContentAssistantService } from './services/medical-content-assistant.service';
import { CommunityKnowledgeGraphService } from './services/community-knowledge-graph.service';
import { CommunityAnalyticsService } from './services/community-analytics.service';
import { CommunitySitemapService } from './services/community-sitemap.service';
import {
  CreateCommunityDto,
  UpdateCommunityDto,
} from './dtos/community-management.dto';
import {
  JoinCommunityDto,
  ReviewMembershipRequestDto,
  UpdateMemberRoleDto,
  CreateInvitationDto,
} from './dtos/membership.dto';
import {
  CreatePostDto,
  UpdatePostDto,
  PinPostDto,
  LockCommentsDto,
  AnalyzeSeoDto,
  AnalyzeReadabilityDto,
  AnalyzeMedicalSafetyDto,
  ScientificReviewInviteDto,
  SubmitReviewSuggestionDto,
  RespondReviewSuggestionDto,
  CompleteScientificReviewDto,
} from './dtos/post.dto';
import {
  CreateCommentDto,
  UpdateCommentDto,
} from './dtos/comment.dto';
import {
  CreateReportDto,
  ResolveReportDto,
  ExecuteModerationActionDto,
  SubmitAppealDto,
} from './dtos/report-moderation.dto';
import { UpdateCommunityNotificationPreferencesDto } from './dtos/notification-preference.dto';
import { parseMarkdownToBlocks } from './domain/content-blocks';
import { EmojiReactionType } from './constants/community.constants';

/**
 * Phase 6 & Contents Integration — Care Community Controller.
 * Unified endpoints for feed, knowledge hub, content editor, SEO studio,
 * Persian readability, medical safety assistant, references, and scientific reviews.
 */
@Controller('community')
export class CommunityController {
  constructor(
    private readonly communityService: CommunityService,
    private readonly membershipService: CommunityMembershipService,
    private readonly followService: ProviderFollowService,
    private readonly postService: CommunityPostService,
    private readonly commentService: CommunityCommentService,
    private readonly reportService: CommunityReportService,
    private readonly moderationService: CommunityModerationService,
    private readonly notificationService: CommunityNotificationService,
    private readonly seoAnalysisService: SeoAnalysisService,
    private readonly readabilityService: ReadabilityService,
    private readonly medicalAssistant: MedicalContentAssistantService,
    private readonly knowledgeGraphService: CommunityKnowledgeGraphService,
    private readonly analyticsService: CommunityAnalyticsService,
    private readonly sitemapService: CommunitySitemapService,
  ) {}

  // ── Community Discovery & CRUD ─────────────────────────────────────

  @Get('discover')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async discoverCommunities(
    @AuthUser() user: AuthenticatedUser,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.communityService.discoverCommunities(user.user_id, {
      category,
      search,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  // ── Feeds: Community Feed & Knowledge Hub ──────────────────────────

  @Get('feed/home')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getHomeFeed(
    @AuthUser() user: AuthenticatedUser,
    @Query('tab') tab?: 'for_you' | 'following',
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.postService.getDiscoveryFeed(user.user_id, {
      tab,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('feed/knowledge-hub')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getKnowledgeHub(
    @AuthUser() user: AuthenticatedUser,
    @Query('specialty') specialty?: string,
    @Query('topic') topic?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.postService.getKnowledgeHubFeed(user.user_id, {
      specialty,
      topic,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('my/owned')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async getMyOwnedCommunity(@AuthUser() user: AuthenticatedUser) {
    return this.communityService.getMyOwnedCommunity(user.user_id);
  }

  @Post()
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async createCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateCommunityDto,
  ) {
    return this.communityService.createCommunity(user.user_id, dto);
  }

  // ── Provider Follow ────────────────────────────────────────────────

  @Post('follow/:providerUserId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async followProvider(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.followService.followProvider(user.user_id, providerUserId);
  }

  @Delete('follow/:providerUserId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async unfollowProvider(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.followService.unfollowProvider(user.user_id, providerUserId);
  }

  // ── Analysis & Content Studio Engines (SEO, Readability, Safety) ───

  @Post('analyze/seo')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async analyzeSeo(@Body() dto: AnalyzeSeoDto) {
    const blocks = dto.blocks || (dto.body_markdown ? parseMarkdownToBlocks(dto.body_markdown).blocks : []);
    return this.seoAnalysisService.analyze({
      title: dto.title,
      slug: dto.slug,
      summary: dto.summary,
      seoTitle: dto.seo_title,
      seoDescription: dto.seo_description,
      focusKeyword: dto.focus_keyword,
      relatedKeywords: dto.related_keywords,
      blocks,
      language: dto.language,
    });
  }

  @Post('analyze/readability')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async analyzeReadability(@Body() dto: AnalyzeReadabilityDto) {
    return this.readabilityService.analyze(dto.text, dto.language);
  }

  @Post('analyze/medical-safety')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async analyzeMedicalSafety(@Body() dto: AnalyzeMedicalSafetyDto) {
    return this.medicalAssistant.evaluate(dto.text, dto.blocks);
  }

  @Get('knowledge-graph')
  @Roles('doctor', 'pharmacist', 'admin', 'patient')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getKnowledgeGraph() {
    return this.knowledgeGraphService.getKnowledgeGraph();
  }

  @Get('link-suggestions')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getLinkSuggestions(@Query('sourceArticleId') sourceArticleId: string) {
    return this.knowledgeGraphService.getLinkSuggestions(sourceArticleId);
  }

  @Get('sitemap.xml')
  @Header('Content-Type', 'application/xml')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getSitemapXml() {
    return this.sitemapService.generateSitemapXml();
  }

  // ── Content Analytics ──────────────────────────────────────────────

  @Get('posts/:postId/analytics')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getPostAnalytics(@Param('postId', ParseUUIDPipe) postId: string) {
    return this.analyticsService.getPostAnalytics(postId);
  }

  @Get('analytics/author-summary')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getAuthorAnalyticsSummary(@AuthUser() user: AuthenticatedUser) {
    return this.analyticsService.getAuthorSummary(user.user_id);
  }

  // ── Posts & Publishing ─────────────────────────────────────────────

  @Post(':communityId/posts')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: CreatePostDto,
  ) {
    return this.postService.createPost(user.user_id, communityId, dto);
  }

  @Get('posts/:postId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async getPostById(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.getPostById(user.user_id, postId);
  }

  @Get('posts/:postId/seo-meta')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async getPostSeoMeta(@Param('postId', ParseUUIDPipe) postId: string) {
    return this.postService.getPostSeoMetadata(postId);
  }

  @Get('posts/:postId/revisions')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getPostRevisions(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.getPostRevisions(user.user_id, postId);
  }

  @Patch('posts/:postId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async updatePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: UpdatePostDto,
  ) {
    return this.postService.updatePost(user.user_id, postId, dto);
  }

  // ── Interactions: Like, Reactions, Bookmark, Poll Vote, Share ──────

  @Post('posts/:postId/like')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async likePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.likePost(user.user_id, postId);
  }

  @Delete('posts/:postId/like')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async unlikePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.unlikePost(user.user_id, postId);
  }

  @Post('posts/:postId/react')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async reactPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body('reaction') reaction: EmojiReactionType,
  ) {
    return this.postService.reactPost(user.user_id, postId, reaction);
  }

  @Delete('posts/:postId/react')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async removeReaction(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.removeReaction(user.user_id, postId);
  }

  @Post('posts/:postId/bookmark')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async bookmarkPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.bookmarkPost(user.user_id, postId);
  }

  @Delete('posts/:postId/bookmark')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async unbookmarkPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.unbookmarkPost(user.user_id, postId);
  }

  @Post('posts/:postId/poll/vote')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async votePoll(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body('option_id') optionId: string,
  ) {
    return this.postService.votePoll(user.user_id, postId, optionId);
  }

  @Post('posts/:postId/share')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async sharePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.sharePost(user.user_id, postId);
  }

  // ── Scientific Review Endpoints ────────────────────────────────────

  @Post('posts/:postId/scientific-review/invite')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async inviteReviewer(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: ScientificReviewInviteDto,
  ) {
    return this.postService.inviteScientificReviewer(user.user_id, postId, dto);
  }

  @Post('posts/:postId/scientific-review/suggestions')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async submitSuggestion(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: SubmitReviewSuggestionDto,
  ) {
    return this.postService.submitReviewSuggestion(user.user_id, postId, dto);
  }

  @Post('posts/:postId/scientific-review/respond')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async respondSuggestion(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: RespondReviewSuggestionDto,
  ) {
    return this.postService.respondReviewSuggestion(user.user_id, postId, dto);
  }

  @Post('posts/:postId/scientific-review/complete')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async completeReview(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: CompleteScientificReviewDto,
  ) {
    return this.postService.completeScientificReview(user.user_id, postId, dto);
  }
}
