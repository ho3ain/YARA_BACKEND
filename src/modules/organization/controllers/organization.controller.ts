import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  AddOrganizationMemberDto,
  CreateOrganizationDto,
  SetMemberStatusDto,
} from '../dtos/organization.dtos';
import { OrganizationService } from '../services/organization.service';

/**
 * OPS-012 — the `org.member.manage` surface (admin/organizations).
 *
 * Every route requires the `org.member.manage` permission (seeded to `admin`)
 * via the shared PermissionGuard; the service owns the per-kind role
 * vocabulary, the membership lifecycle rules and the audit rows. Only the
 * member-management foundation lives here — org dashboards/screens are later
 * phases.
 */
@ApiTags('admin-organizations')
@Controller('admin/organizations')
@UseGuards(JwtAccessGuard, PermissionGuard)
@ApiBearerAuth('bearer')
@Permissions('org.member.manage')
export class OrganizationController {
  constructor(private readonly organizations: OrganizationService) {}

  @Post()
  @ApiOperation({ summary: 'Create an organization (pharmacy | support_team | clinic), audited' })
  create(@Body() dto: CreateOrganizationDto, @AuthUser() actor: AuthenticatedUser) {
    return this.organizations.createOrganization(dto, actor);
  }

  @Get()
  @ApiOperation({ summary: 'List organizations (explicit projection)' })
  list() {
    return this.organizations.listOrganizations();
  }

  @Get(':org_id/members')
  @ApiOperation({ summary: 'List members of an organization (explicit projection)' })
  listMembers(@Param('org_id', ParseUUIDPipe) orgId: string) {
    return this.organizations.listMembers(orgId);
  }

  @Post(':org_id/members')
  @ApiOperation({ summary: 'Add a member (per-kind role vocabulary; re-activates an ended membership), audited' })
  addMember(
    @Param('org_id', ParseUUIDPipe) orgId: string,
    @Body() dto: AddOrganizationMemberDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.organizations.addMember(orgId, dto, actor);
  }

  @Patch(':org_id/members/:member_id/status')
  @ApiOperation({ summary: "Suspend or reactivate a membership ('suspended' ⇒ immediate zero access), audited" })
  setStatus(
    @Param('org_id', ParseUUIDPipe) orgId: string,
    @Param('member_id', ParseUUIDPipe) memberId: string,
    @Body() dto: SetMemberStatusDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.organizations.setMemberStatus(orgId, memberId, dto.status as 'active' | 'suspended', actor);
  }

  @Delete(':org_id/members/:member_id')
  @ApiOperation({ summary: 'Remove a member (membership row is kept as history with ended_at), audited' })
  remove(
    @Param('org_id', ParseUUIDPipe) orgId: string,
    @Param('member_id', ParseUUIDPipe) memberId: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.organizations.removeMember(orgId, memberId, actor);
  }
}
