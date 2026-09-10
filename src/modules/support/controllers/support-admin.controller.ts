import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SupportCategoryAdminService } from '../services/support-category-admin.service';

/** OPS-054 — category create payload (slug is the stable identity). */
export class SupportCategoryCreateDto {
  @ApiProperty({ description: 'Stable slug identity ([a-z0-9-], unique)' })
  @IsString()
  @Length(1, 80)
  @Matches(/^[a-z0-9-]+$/, {
    message: 'slug must be lowercase letters, digits and dashes',
  })
  slug!: string;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  name_fa!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  parent_id?: string | null;
}

/** OPS-054 — category lifecycle update (slug immutable, NO hard delete). */
export class SupportCategoryUpdateDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  name_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  parent_id?: string | null;
}

/** OPS-012 vocabulary reuse — suspend/reactivate a membership. */
export class SetMemberStatusDto {
  @ApiProperty({ enum: ['active', 'suspended'] })
  @IsIn(['active', 'suspended'])
  status!: 'active' | 'suspended';
}

/**
 * OPS-054 — the Admin support management surface:
 *   - category CRUD over the CANONICAL support_categories table
 *     (`support.category.manage` route gate + LIVE membership policy inside
 *     the service: platform admin OR active support-team supervisor/admin;
 *     agents are 403 deny-audited);
 *   - support-team workload: REAL DB-backed open-ticket counts per assignee
 *     (`orgs.read` — the same roster-visibility gate as the members list;
 *     counts are server GROUP BY aggregates, never client math).
 *
 * Membership lifecycle itself (roster add/suspend/remove) stays EXACTLY on
 * the OPS-012 organization surface — no parallel system, audits `org.member.*`.
 */
@ApiTags('support')
@ApiBearerAuth('bearer')
@Controller('admin/support')
@UseGuards(JwtAccessGuard, PermissionGuard)
export class SupportAdminController {
  constructor(private readonly categoryAdmin: SupportCategoryAdminService) {}

  @Get('categories')
  @Permissions('support.category.manage')
  @ApiOperation({
    summary:
      'ALL support categories incl. disabled (management view; the staff read endpoint stays enabled-only). support.category.manage + live supervisor/admin membership policy',
  })
  @ApiOkResponse({ description: 'Full category list (name_fa order)' })
  @ApiForbiddenResponse({
    description:
      'PERMISSION_DENIED | SUPPORT_PERMISSION_DENIED (agents are deny-audited)',
  })
  listAll(@AuthUser() actor: AuthenticatedUser) {
    return this.categoryAdmin.listAll(actor);
  }

  @Post('categories')
  @Permissions('support.category.manage')
  @ApiOperation({
    summary:
      'Create a support category (enabled by default; audited support.category.created)',
  })
  @ApiCreatedResponse({ description: 'Created category' })
  @ApiConflictResponse({
    description: 'SUPPORT_CATEGORY_DUPLICATE (slug unique)',
  })
  create(
    @Body() dto: SupportCategoryCreateDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.categoryAdmin.create(actor, dto);
  }

  @Patch('categories/:category_id')
  @Permissions('support.category.manage')
  @ApiOperation({
    summary:
      'Update name_fa / enabled / parent_id (slug IMMUTABLE; no hard delete — disabled is the lifecycle; audited support.category.updated)',
  })
  @ApiOkResponse({ description: 'Updated category' })
  @ApiNotFoundResponse({ description: 'Category or parent not found' })
  @ApiConflictResponse({
    description: 'SUPPORT_CATEGORY_CYCLE (self-parent)',
  })
  update(
    @Param('category_id', ParseUUIDPipe) categoryId: string,
    @Body() dto: SupportCategoryUpdateDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.categoryAdmin.update(actor, categoryId, dto);
  }

  @Get('teams/:org_id/workload')
  @Permissions('orgs.read')
  @ApiOperation({
    summary:
      'Open-ticket counts per assignee of ONE support-team org — REAL server GROUP BY over chat_conversations (active statuses only, deleted excluded). Never client-side math.',
  })
  @ApiOkResponse({
    description:
      'Per-assignee open counts (agents without open tickets are absent)',
  })
  @ApiNotFoundResponse({ description: 'Unknown org or not a support_team' })
  workload(
    @Param('org_id', ParseUUIDPipe) orgId: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.categoryAdmin.workload(actor, orgId);
  }
}
