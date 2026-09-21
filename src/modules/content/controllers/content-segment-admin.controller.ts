import {
  ParseUUIDPipe,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UpsertSegmentDto } from '../dto/content-campaign.dto';
import { ContentSegmentService } from '../services/content-segment.service';

/**
 * Segment administration: the reusable half of the audience engine.
 *
 * A segment is one validated rule tree that articles and campaigns inherit, so
 * "patients on insulin who finished their profile" is defined once and reviewed
 * once instead of being retyped per article — and editing it changes every
 * audience that references it, which is the only reason a shared definition beats
 * a copy.
 *
 * What it cannot do: produce a member list. `estimate` counts rows and groups
 * them by role, the response is a number plus a breakdown, and there is no
 * route here that returns a user id, a phone number or a clinical value.
 */
@ApiTags('content')
@ApiBearerAuth('bearer')
@Controller('content/admin/segments')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ContentSegmentAdminController {
  constructor(private readonly segments: ContentSegmentService) {}

  @Get()
  list(
    @Query('enabled_only') enabledOnly?: string,
    @Query('page') page?: string,
    @Query('per_page') perPage?: string,
  ) {
    return this.segments.list({
      enabled_only: enabledOnly === 'true',
      page: page ? Number(page) : 1,
      per_page: perPage ? Number(perPage) : 20,
    });
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Create or edit a saved audience definition',
    description:
      'The rule is validated and complexity-budgeted exactly as an article rule is, then estimated against the live reader base. The estimate snapshot is stored as an aggregate; no members are materialised.',
  })
  upsert(@AuthUser() actor: AuthenticatedUser, @Body() dto: UpsertSegmentDto) {
    return this.segments.upsert({ ...dto, actor_user_id: actor.user_id });
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Segment with its live estimate and what references it',
  })
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.segments.detail(id);
  }

  @Post(':id/estimate')
  @HttpCode(200)
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Re-count the segment against the database',
    description:
      'Count and per-role breakdown only, throttled: this is the endpoint that asks how many people match.',
  })
  estimate(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.segments.estimate(id, actor.user_id);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Delete an unused segment',
    description:
      'Refused while any article or campaign still references it, so a delete cannot silently widen an audience.',
  })
  remove(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.segments.remove(id, actor.user_id);
  }
}
