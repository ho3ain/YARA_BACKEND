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
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { OptionalJwtAccessGuard } from '../auth/guards/optional-jwt-access.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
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

const GUEST_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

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

  private actorId(user: AuthenticatedUser | undefined): string {
    const actorId = user?.user_id || user?.sub;
    if (!actorId) throw new UnauthorizedException();
    return actorId;
  }

  private isAdmin(user: AuthenticatedUser): boolean {
    return user.role === 'admin' || user.role === 'super_admin';
  }

  // ── Community Discovery & CRUD ─────────────────────────────────────

  @Get('discover')
  @UseGuards(OptionalJwtAccessGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async discoverCommunities(
    @AuthUser() user: AuthenticatedUser | undefined,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    const actorId = user?.user_id || user?.sub || GUEST_ACTOR_ID;
    return this.communityService.discoverCommunities(actorId, {
      category,
      search,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  // ── Feeds: Community Feed & Knowledge Hub ──────────────────────────

  @Get('feed/home')
  @UseGuards(OptionalJwtAccessGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getHomeFeed(
    @AuthUser() user: AuthenticatedUser | undefined,
    @Query('tab') tab?: 'for_you' | 'following',
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    const actorId = user?.user_id || user?.sub || GUEST_ACTOR_ID;
    return this.postService.getDiscoveryFeed(actorId, {
      tab,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('feed/knowledge-hub')
  @UseGuards(OptionalJwtAccessGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getKnowledgeHub(
    @AuthUser() user: AuthenticatedUser | undefined,
    @Query('specialty') specialty?: string,
    @Query('topic') topic?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    const actorId = user?.user_id || user?.sub || GUEST_ACTOR_ID;
    return this.postService.getKnowledgeHubFeed(actorId, {
      specialty,
      topic,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('my/owned')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async getMyOwnedCommunity(@AuthUser() user: AuthenticatedUser) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.communityService.getMyOwnedCommunity(user.user_id || user.sub);
  }

  @Post()
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async createCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateCommunityDto,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.communityService.createCommunity(user.user_id || user.sub, dto);
  }

  // ── Restored community lifecycle, membership and content routes ─────
  // These routes were present in the Phase 6 public contract. Keep them
  // beside the newer feed routes instead of leaving App consumers with
  // undocumented or nonexistent endpoints.

  @Get('my/memberships')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getMyMemberships(@AuthUser() user: AuthenticatedUser) {
    return this.membershipService.getMyMemberships(this.actorId(user));
  }

  @Post(':communityId/join')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async joinCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: JoinCommunityDto,
  ) {
    return this.membershipService.joinCommunity(this.actorId(user), communityId, dto);
  }

  @Post(':communityId/leave')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async leaveCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.membershipService.leaveCommunity(this.actorId(user), communityId);
  }

  @Get(':communityId/members')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async listMembers(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Query('role') role?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.membershipService.listMembers(
      this.actorId(user), communityId,
      {
        role, status,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
      this.isAdmin(user),
    );
  }

  @Post(':communityId/members/:targetUserId/review')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async reviewMembershipRequest(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Param('targetUserId', ParseUUIDPipe) targetUserId: string,
    @Body() dto: ReviewMembershipRequestDto,
  ) {
    return this.membershipService.reviewMembershipRequest(
      this.actorId(user), communityId, targetUserId, dto,
    );
  }

  @Patch(':communityId/members/:targetUserId/role')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async updateMemberRole(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Param('targetUserId', ParseUUIDPipe) targetUserId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.membershipService.updateMemberRole(
      this.actorId(user), communityId, targetUserId, dto,
    );
  }

  @Post(':communityId/invitations')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createInvitation(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.membershipService.createInvitation(this.actorId(user), communityId, dto);
  }

  @Get(':communityId/posts')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listCommunityPosts(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Query('post_type') postType?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.postService.listCommunityFeed(
      this.actorId(user), communityId,
      {
        post_type: postType,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
    );
  }

  @Delete('posts/:postId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async deletePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.deletePost(this.actorId(user), postId, this.isAdmin(user));
  }

  @Post('posts/:postId/pin')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async pinPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: PinPostDto,
  ) {
    return this.postService.setPinPost(this.actorId(user), postId, dto);
  }

  @Post('posts/:postId/lock-comments')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async lockComments(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: LockCommentsDto,
  ) {
    return this.postService.setLockComments(this.actorId(user), postId, dto);
  }

  @Get('posts/:postId/comments')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listComments(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.commentService.listCommentsForPost(
      this.actorId(user), postId,
      { limit: limit ? Number(limit) : undefined, offset: offset ? Number(offset) : undefined },
    );
  }

  @Post('posts/:postId/comments')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  async createComment(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: CreateCommentDto,
  ) {
    return this.commentService.createComment(this.actorId(user), postId, dto);
  }

  @Patch('comments/:commentId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  async updateComment(
    @AuthUser() user: AuthenticatedUser,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() dto: UpdateCommentDto,
  ) {
    return this.commentService.updateComment(this.actorId(user), commentId, dto);
  }

  @Delete('comments/:commentId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  async deleteComment(
    @AuthUser() user: AuthenticatedUser,
    @Param('commentId', ParseUUIDPipe) commentId: string,
  ) {
    return this.commentService.deleteComment(this.actorId(user), commentId, this.isAdmin(user));
  }

  @Post(':communityId/reports')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async submitReport(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: CreateReportDto,
  ) {
    return this.reportService.submitReport(this.actorId(user), communityId, dto);
  }

  @Get(':communityId/reports')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async listCommunityReports(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.reportService.listReports(this.actorId(user), {
      communityId, status,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('reports/:reportId/resolve')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async resolveReport(
    @AuthUser() user: AuthenticatedUser,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() dto: ResolveReportDto,
  ) {
    return this.reportService.resolveReport(this.actorId(user), reportId, dto);
  }

  @Post(':communityId/moderation/actions')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async executeModerationAction(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: ExecuteModerationActionDto,
  ) {
    return this.moderationService.executeAction(
      this.actorId(user), communityId, dto, this.isAdmin(user),
    );
  }

  @Post('moderation/actions/:actionId/appeal')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async submitAppeal(
    @AuthUser() user: AuthenticatedUser,
    @Param('actionId', ParseUUIDPipe) actionId: string,
    @Body() dto: SubmitAppealDto,
  ) {
    return this.moderationService.submitAppeal(this.actorId(user), actionId, dto);
  }

  @Get('notifications/preferences')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getGlobalNotificationPreferences(@AuthUser() user: AuthenticatedUser) {
    return this.notificationService.getPreferences(this.actorId(user));
  }

  @Patch('notifications/preferences')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async updateGlobalNotificationPreferences(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UpdateCommunityNotificationPreferencesDto,
  ) {
    return this.notificationService.updatePreferences(this.actorId(user), null, dto);
  }

  @Get(':communityId/notifications/preferences')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getNotificationPreferences(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.notificationService.getPreferences(this.actorId(user), communityId);
  }

  @Patch(':communityId/notifications/preferences')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async updateNotificationPreferences(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: UpdateCommunityNotificationPreferencesDto,
  ) {
    return this.notificationService.updatePreferences(this.actorId(user), communityId, dto);
  }

  // ── Provider Follow ────────────────────────────────────────────────

  @Post('follow/:providerUserId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async followProvider(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.followService.followProvider(user.user_id || user.sub, providerUserId);
  }

  @Delete('follow/:providerUserId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async unfollowProvider(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.followService.unfollowProvider(user.user_id || user.sub, providerUserId);
  }

  // ── Analysis & Content Studio Engines (SEO, Readability, Safety) ───

  @Post('analyze/seo')
  @UseGuards(OptionalJwtAccessGuard)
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
  @UseGuards(OptionalJwtAccessGuard)
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async analyzeReadability(@Body() dto: AnalyzeReadabilityDto) {
    return this.readabilityService.analyze(dto.text, dto.language);
  }

  @Post('analyze/medical-safety')
  @UseGuards(OptionalJwtAccessGuard)
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async analyzeMedicalSafety(@Body() dto: AnalyzeMedicalSafetyDto) {
    return this.medicalAssistant.evaluate(dto.text, dto.blocks);
  }

  @Get('knowledge-graph')
  @UseGuards(OptionalJwtAccessGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getKnowledgeGraph() {
    return this.knowledgeGraphService.getKnowledgeGraph();
  }

  @Get('link-suggestions')
  @UseGuards(OptionalJwtAccessGuard)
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
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getPostAnalytics(@Param('postId', ParseUUIDPipe) postId: string) {
    return this.analyticsService.getPostAnalytics(postId);
  }

  @Get('analytics/author-summary')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getAuthorAnalyticsSummary(@AuthUser() user: AuthenticatedUser) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.analyticsService.getAuthorSummary(user.user_id || user.sub);
  }

  // ── Posts & Publishing ─────────────────────────────────────────────

  @Post(':communityId/posts')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: CreatePostDto,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.createPost(user.user_id || user.sub, communityId, dto);
  }

  @Get('posts/:postId')
  @UseGuards(OptionalJwtAccessGuard)
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async getPostById(
    @AuthUser() user: AuthenticatedUser | undefined,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    const actorId = user?.user_id || user?.sub || GUEST_ACTOR_ID;
    return this.postService.getPostById(actorId, postId);
  }

  @Get('posts/:postId/seo-meta')
  @UseGuards(OptionalJwtAccessGuard)
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async getPostSeoMeta(@Param('postId', ParseUUIDPipe) postId: string) {
    return this.postService.getPostSeoMetadata(postId);
  }

  @Get('posts/:postId/revisions')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getPostRevisions(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.getPostRevisions(user.user_id || user.sub, postId);
  }

  @Patch('posts/:postId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async updatePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: UpdatePostDto,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.updatePost(user.user_id || user.sub, postId, dto);
  }

  // ── Interactions: Like, Reactions, Bookmark, Poll Vote, Share ──────

  @Post('posts/:postId/like')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async likePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.likePost(user.user_id || user.sub, postId);
  }

  @Delete('posts/:postId/like')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async unlikePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.unlikePost(user.user_id || user.sub, postId);
  }

  @Post('posts/:postId/react')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async reactPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body('reaction') reaction: EmojiReactionType,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.reactPost(user.user_id || user.sub, postId, reaction);
  }

  @Delete('posts/:postId/react')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async removeReaction(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.removeReaction(user.user_id || user.sub, postId);
  }

  @Post('posts/:postId/bookmark')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async bookmarkPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.bookmarkPost(user.user_id || user.sub, postId);
  }

  @Delete('posts/:postId/bookmark')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async unbookmarkPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.unbookmarkPost(user.user_id || user.sub, postId);
  }

  @Post('posts/:postId/poll/vote')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async votePoll(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body('option_id') optionId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.votePoll(user.user_id || user.sub, postId, optionId);
  }

  @Post('posts/:postId/share')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async sharePost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.sharePost(user.user_id || user.sub, postId);
  }

  // ── Scientific Review Endpoints ────────────────────────────────────

  @Post('posts/:postId/scientific-review/invite')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async inviteReviewer(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: ScientificReviewInviteDto,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.inviteScientificReviewer(user.user_id || user.sub, postId, dto);
  }

  @Post('posts/:postId/scientific-review/suggestions')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async submitSuggestion(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: SubmitReviewSuggestionDto,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.submitReviewSuggestion(user.user_id || user.sub, postId, dto);
  }

  @Post('posts/:postId/scientific-review/respond')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async respondSuggestion(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: RespondReviewSuggestionDto,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.respondReviewSuggestion(user.user_id || user.sub, postId, dto);
  }

  @Post('posts/:postId/scientific-review/complete')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async completeReview(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: CompleteScientificReviewDto,
  ) {
    if (!user?.user_id && !user?.sub) throw new UnauthorizedException();
    return this.postService.completeScientificReview(user.user_id || user.sub, postId, dto);
  }

  // Community identifiers are resolved after all static routes so slug/ID
  // lookup cannot shadow discovery, taxonomy, search, or sitemap routes.
  @Get(':communityId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'caregiver', 'super_admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId') communityId: string,
  ) {
    return this.communityService.getCommunity(this.actorId(user), communityId);
  }

  @Patch(':communityId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async updateCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: UpdateCommunityDto,
  ) {
    return this.communityService.updateCommunity(
      this.actorId(user), communityId, dto, this.isAdmin(user),
    );
  }

  @Post(':communityId/pause')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async pauseCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.communityService.togglePauseCommunity(
      this.actorId(user), communityId, true,
    );
  }

  @Post(':communityId/resume')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async resumeCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.communityService.togglePauseCommunity(
      this.actorId(user), communityId, false,
    );
  }

  @Delete(':communityId')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async archiveCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.communityService.archiveCommunity(
      this.actorId(user), communityId, this.isAdmin(user),
    );
  }

}
