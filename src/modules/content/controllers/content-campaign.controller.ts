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
import { CampaignInteractionDto } from '../dto/content-campaign.dto';
import { ContentInteractionKind } from '../enums/content-interaction.enum';
import { ContentCampaignReaderService } from '../services/content-campaign-reader.service';

/**
 * The reader's campaign surface.
 *
 * One question is asked here — "what is live for me right now" — and it is
 * answered by the same eligibility engine that decides the feed, with the same
 * exclusions and the same frequency caps. There is no route to mark a campaign as
 * seen by a device, no subscribe form and no "notify me": a campaign is visible
 * because it was checked against this reader, and it stops being visible when the
 * reader dismisses it or the window closes.
 */
@ApiTags('content')
@ApiBearerAuth('bearer')
@Controller('content/campaigns')
@UseGuards(JwtAccessGuard, RolesGuard)
// The same role set as the content reader surface. A campaign is targeted at
// readers, so a role that is not a reader has nothing to ask here — and leaving the
// decorator off would have let any authenticated account enumerate what is live.
@Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
export class ContentCampaignController {
  constructor(private readonly campaigns: ContentCampaignReaderService) {}

  @Get('for-me')
  @ApiOperation({
    summary:
      'Active campaigns this reader is eligible for, with their resolved CTA',
    description:
      'Each entry carries the article card fields it points at and the CTA the backend resolved for this reader, so the app renders and acts without a second eligibility call.',
  })
  forMe(@AuthUser() actor: AuthenticatedUser, @Query('limit') limit?: string) {
    return this.campaigns.forReader({
      user_id: actor.user_id,
      limit: limit ? Number(limit) : 5,
    });
  }

  @Post(':id/impression')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Record that this reader was actually shown the campaign',
  })
  impression(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.campaigns.recordInteraction(
      id,
      ContentInteractionKind.CAMPAIGN_IMPRESSION,
      actor.user_id,
      'FEED',
    );
  }

  @Post(':id/interaction')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'CAMPAIGN_CLICK or CAMPAIGN_DISMISS' })
  interact(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CampaignInteractionDto,
  ) {
    return this.campaigns.recordInteraction(
      id,
      dto.kind as unknown as ContentInteractionKind,
      actor.user_id,
      dto.surface ?? 'FEED',
    );
  }
}
