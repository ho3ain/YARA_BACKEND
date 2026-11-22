import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Query,
  UseGuards,
  Headers,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ForYouService } from '../services/for-you.service';
import {
  ForYouFeedQueryDto,
  ForYouFeedResponseDto,
  ForYouFeedbackDto,
  ForYouPreferencesDto,
  ForYouConsentDto,
} from '../dto/for-you.dto';

@ApiTags('For You & Recommendations')
@Controller('api/v1/for-you')
export class ForYouController {
  constructor(private readonly forYouService: ForYouService) {}

  @Get('feed')
  @ApiOperation({ summary: 'Get verified personalized or discovery recommendations' })
  @ApiOkResponse({ type: ForYouFeedResponseDto })
  async getFeed(
    @Query() query: ForYouFeedQueryDto,
    @Headers('x-user-id') headerUserId?: string,
  ): Promise<ForYouFeedResponseDto> {
    const userId = headerUserId || 'anonymous-user';
    return this.forYouService.getFeed(userId, query);
  }

  @Post('feedback')
  @ApiOperation({ summary: 'Submit recommendation feedback or dismissal' })
  async submitFeedback(
    @Body() feedback: ForYouFeedbackDto,
    @Headers('x-user-id') headerUserId?: string,
  ) {
    const userId = headerUserId || 'anonymous-user';
    return this.forYouService.recordFeedback(userId, feedback);
  }

  @Get('admin/status')
  @ApiOperation({ summary: 'Admin inspection of recommendation engine status and policies' })
  getAdminStatus() {
    return {
      rulesVersion: '2026.11-R1',
      killSwitchActive: ForYouService.getKillSwitchState(),
      suppressedCategories: ForYouService.getSuppressedCategories(),
      supportedCategories: [
        'NEXT_BEST_ACTION',
        'SUGGESTED_DOCTORS',
        'CARE_CONTINUITY',
        'RELEVANT_SERVICES',
        'HEALTH_GOALS',
        'EDUCATIONAL_CONTENT',
        'DISCOVERY',
        'HISTORY_FEEDBACK',
      ],
    };
  }

  @Post('admin/kill-switch')
  @ApiOperation({ summary: 'Emergency Kill Switch for recommendation engine' })
  setKillSwitch(@Body('active') active: boolean) {
    ForYouService.setKillSwitch(Boolean(active));
    return {
      killSwitchActive: ForYouService.getKillSwitchState(),
      message: active ? 'Kill Switch activated' : 'Kill Switch deactivated',
    };
  }
}
