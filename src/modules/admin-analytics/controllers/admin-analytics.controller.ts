import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '../../auth/decorators/permissions.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { AdminAnalyticsQueryDto } from '../dtos/admin-analytics.dto';
import { AdminAnalyticsService } from '../services/admin-analytics.service';

/**
 * OPS-102 — `GET /admin/analytics/summary`.
 *
 * Gate: the repo's locked OPS-011/OPS-016 convention is PERMISSION ONLY
 * ("the gate is the permission, not the role"). This surface reuses the
 * ALREADY SEEDED `admin.overview.read` permission (migration
 * 1791000000000) — same audience, same aggregate-only sensitivity class,
 * so NO new permission row and NO migration is introduced. Without the
 * seeded grant any account — admin included — gets 403 PERMISSION_DENIED.
 */
@ApiTags('admin-analytics')
@Controller('admin/analytics')
@UseGuards(JwtAccessGuard, PermissionGuard)
@ApiBearerAuth('bearer')
@Permissions('admin.overview.read')
export class AdminAnalyticsController {
  constructor(private readonly analyticsService: AdminAnalyticsService) {}

  @Get('summary')
  @ApiOperation({
    summary:
      'Aggregate operations analytics per workspace (support/pharmacy/content); GROUP BY over real tables, aggregate-only, no PII',
  })
  summary(@Query() query: AdminAnalyticsQueryDto) {
    return this.analyticsService.summary(query);
  }
}
