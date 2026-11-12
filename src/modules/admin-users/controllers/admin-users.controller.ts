import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { PermissionsService } from '../../auth/services/permissions.service';
import { ListUsersQueryDto } from '../dtos/list-users.dto';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CreateStaffUserDto,
  ListStaffUsersQueryDto,
  SetUserStatusDto,
  UpdateUserRoleDto,
} from '../dtos/staff-user.dtos';
import { AdminUsersService } from '../services/admin-users.service';

function requestContext(req: Request) {
  const correlation = req.headers?.['x-request-id'];
  return {
    ip: req.ip,
    correlationId: typeof correlation === 'string' ? correlation : undefined,
  };
}

/**
 * OPS-010 — the admin surface for staff account provisioning.
 *
 * Every route requires the `users.manage` permission (seeded to `admin` by the
 * OPS-011 data migration) and is guarded before it reads or writes anything.
 * Since OPS-011 the gate is the permission, not the role: a grant delegates
 * this surface to another role without a code change, and revocation cuts
 * access on the next request. RolesGuard no longer fronts this controller.
 *
 * The service owns every rule (self-lockout, last-admin, audit); this
 * controller only translates HTTP.
 */
@ApiTags('admin-users')
@Controller('admin/users')
@UseGuards(JwtAccessGuard, PermissionGuard)
@ApiBearerAuth('bearer')
export class AdminUsersController {
  constructor(
    private readonly adminUsers: AdminUsersService,
    private readonly permissions: PermissionsService,
  ) {}

  /**
   * OPS-031: the read surface is gated by `users.read` (seeded to admin by
   * migration 1791000000001); the write surfaces keep `users.manage`.
   * Method-level @Permissions overrides the removed class-level default —
   * role-agnostic per the locked OPS-011 convention. Unmasked email/phone in
   * the response requires `users.pii.read`, resolved live per request — the
   * SERVER masks, the frontend never hides.
   */
  @Get()
  @Permissions('users.read')
  @ApiOperation({
    summary:
      'Admin list of accounts — page/limit/q/role/status/date filters; email/phone masked unless the caller holds users.pii.read',
  })
  list(
    @Query() query: ListUsersQueryDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.adminUsers.listStaffUsers(query, actor);
  }

  @Post()
  @Permissions('users.manage')
  @ApiOperation({
    summary:
      'Provision a staff account (support/pharmacist/doctor/admin) with an invite',
  })
  create(
    @Body() dto: CreateStaffUserDto,
    @AuthUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.adminUsers.createStaffUser(dto, actor, requestContext(req));
  }

  @Patch(':user_id/role')
  @Permissions('users.manage')
  @ApiOperation({
    summary:
      'Change a staff account role (self-lockout and last-admin guarded, audited)',
  })
  updateRole(
    @Param('user_id', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateUserRoleDto,
    @AuthUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.adminUsers.updateUserRole(
      userId,
      dto,
      actor,
      requestContext(req),
    );
  }

  @Patch(':user_id/status')
  @Permissions('users.manage')
  @ApiOperation({
    summary:
      "Set an account status ('active'/'suspended'); suspended ⇒ login refused",
  })
  setStatus(
    @Param('user_id', ParseUUIDPipe) userId: string,
    @Body() dto: SetUserStatusDto,
    @AuthUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.adminUsers.setUserStatus(
      userId,
      dto,
      actor,
      requestContext(req),
    );
  }

  @Post(':user_id/password-reset')
  @HttpCode(200)
  @Permissions('users.manage')
  @ApiOperation({
    summary:
      'Issue a single-use password reset. The raw token is never returned. Email acceptance is not inbox delivery.',
  })
  requestPasswordReset(
    @Param('user_id', ParseUUIDPipe) userId: string,
    @AuthUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.adminUsers.requestPasswordReset(
      userId,
      actor,
      requestContext(req),
    );
  }

  @Post(':user_id/temporary-password')
  @HttpCode(200)
  @Permissions('users.manage')
  @ApiOperation({
    summary:
      'Replace the password with a one-time temporary password, force a change, and revoke sessions. The password is returned once and is not audited.',
  })
  issueTemporaryPassword(
    @Param('user_id', ParseUUIDPipe) userId: string,
    @AuthUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.adminUsers.issueTemporaryPassword(
      userId,
      actor,
      requestContext(req),
    );
  }
}
