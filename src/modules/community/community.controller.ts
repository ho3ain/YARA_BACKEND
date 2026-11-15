import {
  Body,
  Controller,
  Delete,
  Get,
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

/**
 * Phase 6 — Care Community Controller.
 * Provides endpoints for community discovery, membership, feed, posting,
 * commenting, provider following, notifications, reports, and moderation.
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

  @Get('feed/home')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getHomeFeed(
    @AuthUser() user: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.postService.getDiscoveryFeed(user.user_id, {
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

  @Get(':communityId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId') communityId: string,
  ) {
    return this.communityService.getCommunity(user.user_id, communityId);
  }

  @Patch(':communityId')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async updateCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: UpdateCommunityDto,
  ) {
    const isAdmin = user.role === 'admin';
    return this.communityService.updateCommunity(
      user.user_id,
      communityId,
      dto,
      isAdmin,
    );
  }

  @Post(':communityId/pause')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async pauseCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.communityService.togglePauseCommunity(
      user.user_id,
      communityId,
      true,
    );
  }

  @Post(':communityId/resume')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async resumeCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.communityService.togglePauseCommunity(
      user.user_id,
      communityId,
      false,
    );
  }

  @Delete(':communityId')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async archiveCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    const isAdmin = user.role === 'admin';
    return this.communityService.archiveCommunity(
      user.user_id,
      communityId,
      isAdmin,
    );
  }

  // ── Membership ─────────────────────────────────────────────────────

  @Get('my/memberships')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getMyMemberships(@AuthUser() user: AuthenticatedUser) {
    return this.membershipService.getMyMemberships(user.user_id);
  }

  @Post(':communityId/join')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async joinCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: JoinCommunityDto,
  ) {
    return this.membershipService.joinCommunity(user.user_id, communityId, dto);
  }

  @Post(':communityId/leave')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async leaveCommunity(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.membershipService.leaveCommunity(user.user_id, communityId);
  }

  @Get(':communityId/members')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async listMembers(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Query('role') role?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    const isAdmin = user.role === 'admin';
    return this.membershipService.listMembers(
      user.user_id,
      communityId,
      {
        role,
        status,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
      isAdmin,
    );
  }

  @Post(':communityId/members/:targetUserId/review')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async reviewMembershipRequest(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Param('targetUserId', ParseUUIDPipe) targetUserId: string,
    @Body() dto: ReviewMembershipRequestDto,
  ) {
    return this.membershipService.reviewMembershipRequest(
      user.user_id,
      communityId,
      targetUserId,
      dto,
    );
  }

  @Patch(':communityId/members/:targetUserId/role')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async updateMemberRole(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Param('targetUserId', ParseUUIDPipe) targetUserId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.membershipService.updateMemberRole(
      user.user_id,
      communityId,
      targetUserId,
      dto,
    );
  }

  @Post(':communityId/invitations')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createInvitation(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.membershipService.createInvitation(
      user.user_id,
      communityId,
      dto,
    );
  }

  // ── Provider Follow ────────────────────────────────────────────────

  @Post('follow/:providerUserId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async followProvider(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.followService.followProvider(user.user_id, providerUserId);
  }

  @Delete('follow/:providerUserId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async unfollowProvider(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.followService.unfollowProvider(user.user_id, providerUserId);
  }

  @Get('my/follows')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getMyFollows(@AuthUser() user: AuthenticatedUser) {
    return this.followService.getFollowedProviders(user.user_id);
  }

  // ── Posts ──────────────────────────────────────────────────────────

  @Get(':communityId/posts')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listCommunityPosts(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Query('post_type') postType?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.postService.listCommunityFeed(user.user_id, communityId, {
      post_type: postType,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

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
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.postService.getPostById(user.user_id, postId);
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

  @Post('posts/:postId/pin')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async pinPost(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: PinPostDto,
  ) {
    return this.postService.setPinPost(user.user_id, postId, dto);
  }

  @Post('posts/:postId/lock-comments')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async lockComments(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: LockCommentsDto,
  ) {
    return this.postService.setLockComments(user.user_id, postId, dto);
  }

  // ── Comments ───────────────────────────────────────────────────────

  @Get('posts/:postId/comments')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listComments(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.commentService.listCommentsForPost(user.user_id, postId, {
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('posts/:postId/comments')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  async createComment(
    @AuthUser() user: AuthenticatedUser,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: CreateCommentDto,
  ) {
    return this.commentService.createComment(user.user_id, postId, dto);
  }

  @Patch('comments/:commentId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  async updateComment(
    @AuthUser() user: AuthenticatedUser,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() dto: UpdateCommentDto,
  ) {
    return this.commentService.updateComment(user.user_id, commentId, dto);
  }

  @Delete('comments/:commentId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  async deleteComment(
    @AuthUser() user: AuthenticatedUser,
    @Param('commentId', ParseUUIDPipe) commentId: string,
  ) {
    const isAdmin = user.role === 'admin';
    return this.commentService.deleteComment(
      user.user_id,
      commentId,
      isAdmin,
    );
  }

  // ── Reporting & Member Moderation ──────────────────────────────────

  @Post(':communityId/reports')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async submitReport(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: CreateReportDto,
  ) {
    return this.reportService.submitReport(user.user_id, communityId, dto);
  }

  @Get(':communityId/reports')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async listCommunityReports(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    const isAdmin = user.role === 'admin';
    return this.reportService.listReports(
      user.user_id,
      {
        communityId,
        status,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
      isAdmin,
    );
  }

  @Post('reports/:reportId/resolve')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async resolveReport(
    @AuthUser() user: AuthenticatedUser,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() dto: ResolveReportDto,
  ) {
    return this.reportService.resolveReport(user.user_id, reportId, dto);
  }

  @Post(':communityId/moderation/actions')
  @Roles('doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async executeModerationAction(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: ExecuteModerationActionDto,
  ) {
    const isAdmin = user.role === 'admin';
    return this.moderationService.executeAction(
      user.user_id,
      communityId,
      dto,
      isAdmin,
    );
  }

  @Post('moderation/actions/:actionId/appeal')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async submitAppeal(
    @AuthUser() user: AuthenticatedUser,
    @Param('actionId', ParseUUIDPipe) actionId: string,
    @Body() dto: SubmitAppealDto,
  ) {
    return this.moderationService.submitAppeal(user.user_id, actionId, dto);
  }

  // ── Notification Preferences ───────────────────────────────────────

  @Get(':communityId/notifications/preferences')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async getNotificationPreferences(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
  ) {
    return this.notificationService.getPreferences(user.user_id, communityId);
  }

  @Patch(':communityId/notifications/preferences')
  @Roles('patient', 'doctor', 'pharmacist', 'admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async updateNotificationPreferences(
    @AuthUser() user: AuthenticatedUser,
    @Param('communityId', ParseUUIDPipe) communityId: string,
    @Body() dto: UpdateCommunityNotificationPreferencesDto,
  ) {
    return this.notificationService.updatePreferences(
      user.user_id,
      communityId,
      dto,
    );
  }
}
