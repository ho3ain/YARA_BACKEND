import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  VERIFIABLE_ENTITY_TYPES,
  VerificationDecisionDto,
  VerificationQueueQueryDto,
  VERIFICATION_STATUSES,
} from '../dtos/verification.dtos';
import { AdminVerificationService } from '../services/adminVerification.service';

/**
 * OPS-014 — the admin verification queue (`org.verify`).
 *
 * `GET /admin/verifications` is the queue the dashboard's
 * "verification pending" alert counts; `:id` is the pair
 * (entity_type, entity_id) because the queue spans two professional kinds
 * without inventing a unifying table. Decisions are final, self-approval is
 * impossible, rejection carries a reason, and both decisions audit.
 */
@ApiTags('admin-verification')
@Controller('admin/verifications')
@UseGuards(JwtAccessGuard, PermissionGuard)
@ApiBearerAuth('bearer')
@Permissions('org.verify')
export class AdminVerificationController {
  constructor(private readonly verification: AdminVerificationService) {}

  @Get()
  @ApiOperation({
    summary:
      'The verification queue (default: PENDING) — the real rows behind the dashboard alert; optional entity_type filter (doctor | pharmacy, ADM-017)',
  })
  queue(@Query() query: VerificationQueueQueryDto) {
    const status = (query.status ??
      'PENDING') as (typeof VERIFICATION_STATUSES)[number];
    const entityType = query.entity_type as
      (typeof VERIFIABLE_ENTITY_TYPES)[number] | undefined;
    return this.verification.listQueue(status, entityType);
  }

  @Post(':entity_type/:entity_id/approve')
  @ApiOperation({
    summary: 'Approve a PENDING verification case (never your own), audited',
  })
  approve(
    @Param('entity_type') entityType: string,
    @Param('entity_id', ParseUUIDPipe) entityId: string,
    @Body() dto: VerificationDecisionDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    this.assertEntityType(entityType);
    return this.verification.decide(
      entityType as (typeof VERIFIABLE_ENTITY_TYPES)[number],
      entityId,
      'APPROVED',
      dto.note,
      actor,
    );
  }

  @Post(':entity_type/:entity_id/reject')
  @ApiOperation({
    summary:
      'Reject a PENDING verification case with a mandatory reason, audited',
  })
  reject(
    @Param('entity_type') entityType: string,
    @Param('entity_id', ParseUUIDPipe) entityId: string,
    @Body() dto: VerificationDecisionDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    this.assertEntityType(entityType);
    return this.verification.decide(
      entityType as (typeof VERIFIABLE_ENTITY_TYPES)[number],
      entityId,
      'REJECTED',
      dto.note,
      actor,
    );
  }

  private assertEntityType(entityType: string): void {
    if (!VERIFIABLE_ENTITY_TYPES.includes(entityType as never)) {
      throw new BadRequestException(
        `Unknown verification entity type '${entityType}'`,
      );
    }
  }
}
