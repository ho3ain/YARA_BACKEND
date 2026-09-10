import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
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
@Permissions('users.manage')
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @Get()
  @ApiOperation({ summary: 'Admin list of accounts (explicit projection, never the full entity)' })
  list(@Query() query: ListStaffUsersQueryDto) {
    return this.adminUsers.listStaffUsers(query.limit ?? 50, query.offset ?? 0);
  }

  @Post()
  @ApiOperation({ summary: 'Provision a staff account (support/pharmacist/doctor/admin) with an invite' })
  create(@Body() dto: CreateStaffUserDto, @AuthUser() actor: AuthenticatedUser) {
    return this.adminUsers.createStaffUser(dto, actor);
  }

  @Patch(':user_id/role')
  @ApiOperation({ summary: 'Change a staff account role (self-lockout and last-admin guarded, audited)' })
  updateRole(
    @Param('user_id', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateUserRoleDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.adminUsers.updateUserRole(userId, dto, actor);
  }

  @Patch(':user_id/status')
  @ApiOperation({ summary: "Set an account status ('active'/'suspended'); suspended ⇒ login refused" })
  setStatus(
    @Param('user_id', ParseUUIDPipe) userId: string,
    @Body() dto: SetUserStatusDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.adminUsers.setUserStatus(userId, dto, actor);
  }
}
