import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
 * Phase 6 & Contents Integration — Care Community Admin Controller.
 * Platform governance, pending publication queue, author pre-approval policies,
 * scientific reviewer qualifications, content moderation, reports, and appeals.
 */
@Controller('admin/community')
export class CommunityAdminController {
  constructor(
    private readonly communityService: CommunityService,
    private readonly reportService: CommunityReportService,
    private readonly moderationService: CommunityModerationService,
    private readonly postService: CommunityPostService,
  ) {}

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

  // ── Author Policies Management ─────────────────────────────────────

  @Get('author-policies')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listAuthorPolicies() {
    return [
      {
        userId: 'auth-1',
        name: 'دکتر نیما فرهادی',
        specialty: 'متخصص غدد و متابولیسم',
        mandatoryApproval: true,
        reason: 'تغییر اخیر حوزه تخصص و نیاز به راستی‌آزمایی بالینی',
        updatedAt: new Date().toISOString(),
      },
      {
        userId: 'auth-2',
        name: 'دکتر احسان باقری',
        specialty: 'متخصص قلب و عروق',
        mandatoryApproval: false,
        reason: 'پروانه و سوابق تأییدشده کامل — انتشار مستقیم',
        updatedAt: new Date().toISOString(),
      },
    ];
  }

  // ── Scientific Reviewers Qualification ─────────────────────────────

  @Get('reviewers')
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listReviewers() {
    return [
      {
        userId: 'rev-1',
        name: 'دکتر مریم صادقی',
        specialty: 'داروسازی بالینی و فارماکوتراپی',
        status: 'QUALIFIED',
        approvedReviewsCount: 14,
        approvedAt: new Date().toISOString(),
      },
      {
        userId: 'rev-2',
        name: 'دکتر کامران احمدی',
        specialty: 'فوق تخصص اینترونشنال کاردیولوژی',
        status: 'QUALIFIED',
        approvedReviewsCount: 9,
        approvedAt: new Date().toISOString(),
      },
    ];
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

  // ── Reports & Moderation ───────────────────────────────────────────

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
}
