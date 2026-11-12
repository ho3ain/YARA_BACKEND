import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsEmail, IsIn, IsString, MaxLength } from 'class-validator';

import { PharmacyStaffService } from '../services/pharmacyStaff.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * OPS-062 — DTOs. Roles are the LOCKED pharmacy vocabulary minus owner
 * (transfer-only): pharmacist | staff.
 */
export class InviteStaffDto {
  @ApiProperty({ example: 'colleague@pharmacy.ir' })
  @IsEmail({}, { message: 'PHARMACY.INVITE_EMAIL_INVALID' })
  @MaxLength(255)
  email: string;

  @ApiProperty({ enum: ['pharmacist', 'staff'] })
  @IsIn(['pharmacist', 'staff'], { message: 'AUTH.ROLE_NOT_ALLOWED' })
  role_in_org: string;
}

export class AcceptStaffInviteDto {
  @ApiProperty({ description: 'The single-use invite token (plaintext)' })
  @IsString()
  @MaxLength(255)
  token: string;
}

export class SetStaffStatusDto {
  @ApiProperty({ enum: ['active', 'suspended'] })
  @IsIn(['active', 'suspended'])
  status: string;
}

/**
 * OPS-062 — the pharmacist workspace staff surface.
 *
 * Two different gate shapes, both server-side:
 *  - staff MANAGEMENT routes: pharmacist role + pharmacy.staff.manage +
 *    the actor's OWN organization (derived from active membership);
 *  - the ACCEPT route: any authenticated pharmacist user (a person joining
 *    an organization is by definition not yet a member of it — membership
 *    is the OUTCOME of this route, produced exclusively through OPS-012).
 */
@ApiTags('pharmacy')
@ApiBearerAuth('bearer')
@Controller('pharmacy/staff')
@UseGuards(
  JwtAuthGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Roles('pharmacist')
export class PharmacyStaffController {
  constructor(private readonly staff: PharmacyStaffService) {}

  @Get()
  @Permissions('pharmacy.staff.manage')
  @ApiOperation({
    summary:
      'Roster = canonical organization membership (OPS-012) + pending invites — full states',
  })
  roster(@AuthUser() actor: AuthenticatedUser) {
    return this.staff.getRoster(actor);
  }

  @Post('invite')
  @Permissions('pharmacy.staff.manage')
  @ApiOperation({
    summary:
      'Invite a colleague (email + role pharmacist|staff) — expiring single-use token, plaintext returned once; audited organization.member.invite_created',
  })
  invite(
    @AuthUser() actor: AuthenticatedUser,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: InviteStaffDto,
  ) {
    return this.staff.inviteStaff(actor, {
      email: dto.email?.trim().toLowerCase(),
      role_in_org: dto.role_in_org,
    });
  }

  @Post('invites/:inviteId/revoke')
  @Permissions('pharmacy.staff.manage')
  @ApiOperation({
    summary:
      'Revoke a PENDING invite (gated single flip; accepted invites cannot be revoked after the fact)',
  })
  revoke(
    @AuthUser() actor: AuthenticatedUser,
    @Param('inviteId') inviteId: string,
  ) {
    return this.staff.revokeInvite(actor, inviteId);
  }

  @Post('invites/accept')
  // OVERRIDE with an empty set: the acceptor is NOT yet a member — the
  // class-level permission gate must not apply to this route (membership is
  // its OUTCOME; the org comes from the invite row, never the client).
  @Permissions()
  @ApiOperation({
    summary:
      'Accept an invite as the AUTHENTICATED user — organization comes from the invite (client cannot pick it); single-use, expiring, email-matched; creates a REAL organization_member via OPS-012',
  })
  accept(
    @AuthUser() actor: AuthenticatedUser,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: AcceptStaffInviteDto,
  ) {
    return this.staff.acceptInvite(actor, dto.token);
  }

  @Patch(':memberId/status')
  @Permissions('pharmacy.staff.manage')
  @ApiOperation({
    summary:
      'Suspend/reactivate a member via OPS-012 — suspension is an immediate server-side zero-access flip',
  })
  setStatus(
    @AuthUser() actor: AuthenticatedUser,
    @Param('memberId') memberId: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: SetStaffStatusDto,
  ) {
    return this.staff.setMemberStatus(
      actor,
      memberId,
      dto.status as 'active' | 'suspended',
    );
  }

  @Delete(':memberId')
  @Permissions('pharmacy.staff.manage')
  @ApiOperation({
    summary:
      'Remove a member via OPS-012 (ended_at stamped; row kept as history; immediate cutoff)',
  })
  remove(
    @AuthUser() actor: AuthenticatedUser,
    @Param('memberId') memberId: string,
  ) {
    return this.staff.removeMember(actor, memberId);
  }
}
