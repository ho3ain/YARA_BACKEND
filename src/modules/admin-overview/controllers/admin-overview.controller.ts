import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '../../auth/decorators/permissions.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { AdminOverviewQueryDto } from '../dtos/admin-overview.dto';
import { AdminOverviewService } from '../services/admin-overview.service';
import { AdminOverviewTrendService } from '../services/admin-overview-trend.service';
import { AdminOverviewHealthService } from '../services/admin-overview-health.service';

/**
 * OPS-030 — `GET /admin/overview` (+ the dashboard-upgrade trend/health
 * siblings).
 *
 * GATE (documented adaptation): the repo's locked OPS-011/OPS-016 convention
 * gates admin surfaces by PERMISSION ONLY ("the gate is the permission, not
 * the role" — role-agnostic delegation by design), so these routes require
 * `admin.overview.read` and do NOT front RolesGuard. The requirement's
 * intent — a bare admin role must never be enough — is preserved exactly:
 * without the seeded grant even an admin gets 403 PERMISSION_DENIED.
 *
 * The permission is seeded to `admin` by migration 1791000000000 (and mirrored
 * to super_admin by SuperAdminFoundation). The trend/health siblings reuse the
 * SAME permission — the documented OPS-102 precedent: same audience, same
 * aggregate-only sensitivity class, so NO new permission row and NO migration.
 */
@ApiTags('admin-overview')
@Controller('admin/overview')
@UseGuards(JwtAccessGuard, PermissionGuard)
@ApiBearerAuth('bearer')
@Permissions('admin.overview.read')
export class AdminOverviewController {
  constructor(
    private readonly overviewService: AdminOverviewService,
    private readonly trendService: AdminOverviewTrendService,
    private readonly healthService: AdminOverviewHealthService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Aggregate operational overview (non-PII counts; date range inclusive, default last 30 days; new-user comparison vs the previous equivalent window + attention center counts)',
  })
  overview(@Query() query: AdminOverviewQueryDto) {
    return this.overviewService.overview(query);
  }

  @Get('trend')
  @ApiOperation({
    summary:
      'Daily trend series for the dashboard (user registrations, prescriptions, refills, support tickets, content interactions, connections) — server-side UTC-day GROUP BY over real tables, dense day completion, aggregate-only',
  })
  trend(@Query() query: AdminOverviewQueryDto) {
    return this.trendService.trend(query);
  }

  @Get('health')
  @ApiOperation({
    summary:
      'Real platform health for the dashboard (API self-report, live database SELECT 1, Redis PING when configured, BullMQ job counts for the registered queues, notification attempts in the last 24h) — unconfigured capabilities report NOT_AVAILABLE, never a guessed HEALTHY',
  })
  health() {
    return this.healthService.health();
  }
}
