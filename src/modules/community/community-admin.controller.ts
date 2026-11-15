import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
import {
  ReviewCommunityDto,
  SuspendCommunityDto,
} from './dtos/community-management.dto';
import {
  ResolveReportDto,
  ReviewAppealDto,
} from './dtos/report-moderation.dto';

/**
 * Phase 6 — Care Community Admin Controller.
 * Platform governance, review queue, suspension, platform-wide reports, and appeals.
 */
@Controller('admin/community')
export class CommunityAdminController {
  constructor(
    private readonly communityService: CommunityService,
    private readonly reportService: CommunityReportService,
    private readonly moderationService: CommunityModerationService,
  ) {}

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
    return this.reportService.listReports(
      user.user_id,
      {
        status,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
      true,
    );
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
  @Roles('admin')
  @Permissions('community.admin')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async listModerationActions(
    @AuthUser() user: AuthenticatedUser,
    @Query('communityId') communityId?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.moderationService.listActions(user.user_id, {
      communityId,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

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
