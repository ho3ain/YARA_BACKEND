import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Inject } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AdminUserDetailService } from '../services/admin-user-detail.service';

/**
 * OPS-032 — Admin User 360 (the highest-privacy-risk surface of Phase 3).
 *
 *   GET /admin/users/:user_id         → users.read        (PII masked unless
 *                                       users.pii.read; per-user reveal audited)
 *   GET /admin/users/:user_id/health  → users.health.read + access_reason (400
 *                                       without it) + the LOCKED health access
 *                                       policy (active connection required —
 *                                       no admin bypass) + health.view audit
 *
 * The correlation id rides the request (set by the client middleware) so the
 * health.view audit row can reference the same id the API answered with.
 */
@ApiTags('admin-users')
@Controller('admin/users')
@UseGuards(JwtAccessGuard, PermissionGuard)
@ApiBearerAuth('bearer')
export class AdminUserDetailController {
  constructor(
    private readonly userDetail: AdminUserDetailService,
    @Inject(REQUEST) private readonly request: Request,
  ) {}

  @Get(':user_id')
  @Permissions('users.read')
  @ApiOperation({
    summary:
      'Admin User 360 — identity/account/role-profile facts (NO clinical fields in the shape); PII masked unless users.pii.read',
  })
  detail(
    @Param('user_id', ParseUUIDPipe) userId: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.userDetail.getUserDetail(userId, actor);
  }

  @Get(':user_id/health')
  @Permissions('users.health.read')
  @ApiQuery({
    name: 'access_reason',
    required: true,
    description:
      'WHY this L2+ view is needed (audited, never logged with clinical payloads)',
  })
  @ApiOperation({
    summary:
      'Admin User 360 health section — requires users.health.read + access_reason; visibility decided by the locked health access policy (no admin bypass); every decision view-audited',
  })
  health(
    @Param('user_id', ParseUUIDPipe) userId: string,
    @Query('access_reason', new DefaultValuePipe('')) accessReason: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    const correlationId =
      (this.request.headers?.['x-request-id'] as string) ?? undefined;
    return this.userDetail.getUserHealth(
      userId,
      actor,
      accessReason,
      correlationId,
    );
  }
}
