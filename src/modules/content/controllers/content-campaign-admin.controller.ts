import {
  ParseUUIDPipe,
  Body,
  Controller,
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
import {
  ChangeCampaignStatusDto,
  CreateCampaignDto,
  PreviewCampaignDto,
  ScheduleCampaignDto,
  UpdateCampaignDto,
  UpsertSegmentDto,
} from '../dto/content-campaign.dto';
import { UpsertAudienceRuleDto } from '../dto/content-admin.dto';
import { ContentCampaignStatus } from '../enums/content-campaign.enum';
import { ContentAudienceRuleService } from '../services/content-audience-rule.service';
import { ContentCampaignService } from '../services/content-campaign.service';
import { ContentCampaignReaderService } from '../services/content-campaign-reader.service';
import { ContentPublicationScheduler } from '../services/content-publication.scheduler';
import { ContentSegmentService } from '../services/content-segment.service';

/**
 * Campaign administration.
 *
 * Admin-only, audited, and shaped so that nothing here can pretend a campaign
 * reached anybody: the transitions are `READY` / `SCHEDULED` / `ACTIVE` /
 * `PAUSED` / `COMPLETED` / `CANCELED`, and activation runs through the same gate
 * the clock uses. There is no "send", no provider field and no recipient list, so
 * the panel cannot be pointed at a phone number even by accident.
 */
@ApiTags('content')
@ApiBearerAuth('bearer')
@Controller('content/admin/campaigns')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ContentCampaignAdminController {
  constructor(
    private readonly campaigns: ContentCampaignService,
    private readonly audience: ContentAudienceRuleService,
    private readonly reader: ContentCampaignReaderService,
    private readonly scheduler: ContentPublicationScheduler,
  ) {}

  @Get()
  list(
    @Query('status') status?: ContentCampaignStatus,
    @Query('placement') placement?: string,
    @Query('page') page?: string,
    @Query('per_page') perPage?: string,
  ) {
    return this.campaigns.list({
      status,
      placement: placement as never,
      page: page ? Number(page) : 1,
      per_page: perPage ? Number(perPage) : 20,
    });
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Create a campaign as DRAFT',
    description:
      'Status is refused on this route: a campaign is only ever moved forward through POST /content/admin/campaigns/:id/status, which gate-checks the audience, the content and the window.',
  })
  create(@AuthUser() actor: AuthenticatedUser, @Body() dto: CreateCampaignDto) {
    return this.campaigns.create({ ...dto, actor_user_id: actor.user_id });
  }

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.detail(id);
  }

  @Post(':id')
  @HttpCode(200)
  update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCampaignDto,
  ) {
    return this.campaigns.update(id, { ...dto, actor_user_id: actor.user_id });
  }

  @Post(':id/schedule')
  @HttpCode(200)
  schedule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScheduleCampaignDto,
  ) {
    return this.campaigns.schedule(id, {
      ...dto,
      actor_user_id: actor.user_id,
    });
  }

  @Post(':id/status')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move a campaign through its lifecycle',
    description:
      'The only way a campaign becomes ACTIVE. The activation gate (audience defined, content published, window valid, objective recorded) is enforced here and in the scheduler, and every move is audited with the actor.',
  })
  status(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeCampaignStatusDto,
  ) {
    return this.campaigns.changeStatus(
      id,
      dto.status,
      actor.user_id,
      dto.note ?? null,
    );
  }

  @Get(':id/audience-rules')
  rulesFor(@Param('id', ParseUUIDPipe) id: string) {
    return this.audience.listForSubject('CAMPAIGN', id);
  }

  @Post(':id/audience-rules')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Attach an INCLUDE/EXCLUDE rule to a campaign',
    description:
      'The same rule language, the same validator and the same estimate as content: a campaign cannot grow a weaker audience model than an article.',
  })
  upsertRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertAudienceRuleDto,
  ) {
    return this.audience.upsert({
      subject_type: 'CAMPAIGN',
      subject_id: id,
      rule_id: dto.rule_id,
      name: dto.name,
      effect: dto.effect,
      rule: dto.rule,
      reason: dto.reason,
      priority: dto.priority,
      enabled: dto.enabled,
      actor_user_id: actor.user_id,
    });
  }

  @Post(':id/preview-as-user')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Would this reader see this campaign, right now?',
    description:
      'Runs the reader-side decision and returns the verdict, the blockers and the matched rule ids. No reader list, no clinical values, no per-person export.',
  })
  preview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PreviewCampaignDto,
  ) {
    return this.reader.previewForUser(id, dto.user_id);
  }

  @Get(':id/analytics')
  @ApiOperation({
    summary: 'Campaign telemetry from recorded interactions',
    description:
      'Impressions, clicks and dismissals counted from content.content_interaction, plus the reach the audience estimate says the campaign could have. Nothing here claims a delivery that did not happen.',
  })
  analytics(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.analytics(id);
  }

  @Post('activation/run')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Run the campaign activation sweep now',
    description:
      'The same pass the cron runs every ten minutes: SCHEDULED whose window has opened becomes ACTIVE if the gate still passes, ACTIVE whose window closed becomes COMPLETED. A campaign that fails the gate is reported and left as it is.',
  })
  runActivation(@AuthUser() actor: AuthenticatedUser) {
    return this.scheduler.runCampaignActivation(actor.user_id);
  }

  @Post(':id/audience-estimate')
  @HttpCode(200)
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  estimate(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.estimate(id);
  }
}
