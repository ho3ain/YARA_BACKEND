import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '../../auth/decorators/permissions.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { AdminOverviewQueryDto } from '../dtos/admin-overview.dto';
import { AdminOverviewService } from '../services/admin-overview.service';

/**
 * OPS-030 — `GET /admin/overview`.
 *
 * GATE (documented adaptation): the repo's locked OPS-011/OPS-016 convention
 * gates admin surfaces by PERMISSION ONLY ("the gate is the permission, not
 * the role" — role-agnostic delegation by design), so this route requires
 * `admin.overview.read` and does NOT front RolesGuard. The requirement's
 * intent — a bare admin role must never be enough — is preserved exactly:
 * without the seeded grant even an admin gets 403 PERMISSION_DENIED.
 *
 * The permission is seeded to `admin` by migration 1791000000000.
 */
@ApiTags('admin-overview')
@Controller('admin/overview')
@UseGuards(JwtAccessGuard, PermissionGuard)
@ApiBearerAuth('bearer')
@Permissions('admin.overview.read')
export class AdminOverviewController {
  constructor(private readonly overviewService: AdminOverviewService) {}

  @Get()
  @ApiOperation({
    summary:
      'Aggregate operational overview (non-PII counts; date range inclusive, default last 30 days)',
  })
  overview(@Query() query: AdminOverviewQueryDto) {
    return this.overviewService.overview(query);
  }
}
