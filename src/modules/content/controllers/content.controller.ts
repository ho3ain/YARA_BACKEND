import {
  ParseUUIDPipe,
  Body,
  Controller,
  Put,
  Get,
  HttpCode,
  NotFoundException,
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
import { ListArticlesDto, QueryFeedDto } from '../dto/content-feed.dto';
import { RecordInteractionDto } from '../dto/content-interaction.dto';
import {
  ContentFeedbackDto,
  TargetPreferenceDto,
  UpdateContentSettingsDto,
} from '../dto/content-preference.dto';
import { CompleteJourneyStepDto } from '../dto/content-journey.dto';
import { ContentArticleStatus } from '../enums/content-status.enum';
import { ContentInteractionKind } from '../enums/content-interaction.enum';
import { ContentArticleService } from '../services/content-article.service';
import { ContentFeedService } from '../services/content-feed.service';
import { ContentInteractionService } from '../services/content-interaction.service';
import { ContentJourneyService } from '../services/content-journey.service';
import { ContentPreferenceService } from '../services/content-preference.service';

/**
 * What the mobile app calls.
 *
 * Every route is reader-scoped: the user id comes from the token and never from a
 * query string, so a client cannot ask for somebody else's feed, saves or
 * preferences. Nothing here returns clinical values — an article's linked
 * medication ids are the ones editorial attached to the article, not the reader's
 * own record.
 *
 * The response shape is the contract: cards already carry their `reason_codes`,
 * resolved `slots` (with fallbacks applied) and a capped product reference, so the
 * app renders what it is given and decides nothing about ordering itself.
 */
@ApiTags('content')
@Controller('content')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
@Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
export class ContentController {
  constructor(
    private readonly feed: ContentFeedService,
    private readonly articles: ContentArticleService,
    private readonly interactions: ContentInteractionService,
    private readonly preferences: ContentPreferenceService,
    private readonly journeys: ContentJourneyService,
  ) {}

  @Get('for-me')
  @ApiOperation({
    summary: 'The personalised feed',
    description:
      'Candidate generation, eligibility, exclusions, scoring, diversity and frequency capping all run here; the app renders this order.',
  })
  forMe(@AuthUser() actor: AuthenticatedUser, @Query() query: QueryFeedDto) {
    return this.feed.forUser({
      user_id: actor.user_id,
      role: actor.role,
      page: query.page,
      limit: query.limit,
    });
  }

  @Get('articles')
  @ApiOperation({
    summary: 'Browse published content, filtered by topic or title',
  })
  async listArticles(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ListArticlesDto,
  ) {
    const result = await this.articles.list({
      status: ContentArticleStatus.PUBLISHED,
      topic_id: query.topic_id,
      language: query.language ?? undefined,
      search: query.q,
      page: query.page,
      limit: query.limit,
    });
    return {
      items: result.items.map((article) => ({
        id: article.id,
        slug: article.slug,
        title: article.title,
        summary: article.summary,
        cover_url: article.cover_url,
        language: article.language,
        reading_minutes: article.reading_minutes,
        published_at: article.published_at,
        topic: article.main_topic
          ? {
              id: article.main_topic.id,
              name: article.main_topic.name,
              slug: article.main_topic.slug,
            }
          : null,
      })),
      page: result.page,
      limit: result.limit,
      total: result.total,
      has_more: result.page * result.limit < result.total,
    };
  }

  @Get('articles/:id')
  @ApiOperation({
    summary:
      'Article detail: body, sources, resolved slots, products, journey, why-this',
    description:
      "A reader outside an article's audience gets 404, not 403: the existence of targeted content is itself the thing being protected.",
  })
  detail(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.feed.detailForUser({
      user_id: actor.user_id,
      role: actor.role,
      article_id: id,
    });
  }

  @Post('articles/:id/impression')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Record that a card was actually seen' })
  impression(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.interactions.record({
      user_id: actor.user_id,
      role: actor.role,
      kind: ContentInteractionKind.IMPRESSION,
      article_id: id,
      surface: 'DETAIL',
    });
  }

  @Post('articles/:id/interaction')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'OPEN / READ / HIDE / CTA_CLICK / PRODUCT_CLICK / ACTION_CLICK / JOURNEY_START',
    description:
      'Retrying the same signal for the same day folds into one row rather than adding another, so a client that retries a timeout does not inflate its own frequency cap.',
  })
  interact(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordInteractionDto,
  ) {
    const position = dto.read_seconds ? Number(dto.read_seconds) : undefined;
    return this.interactions.record({
      user_id: actor.user_id,
      role: actor.role,
      article_id: dto.article_id ?? id,
      kind: dto.kind,
      slot_id: dto.slot_id ?? null,
      position: Number.isFinite(position) ? position : null,
      reason_code: dto.reason ?? null,
      surface: dto.surface ?? 'DETAIL',
    });
  }

  @Post('articles/:id/save')
  @HttpCode(200)
  @ApiOperation({ summary: 'Save for later' })
  save(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TargetPreferenceDto,
  ) {
    return this.preferences.saveArticle(actor.user_id, dto.target_id ?? id);
  }

  @Post('articles/:id/unsave')
  @HttpCode(200)
  unsave(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TargetPreferenceDto,
  ) {
    return this.preferences.unsaveArticle(actor.user_id, dto.target_id ?? id);
  }

  @Post('articles/:id/hide')
  @HttpCode(200)
  @ApiOperation({ summary: 'Never show this article to me again' })
  hide(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.preferences.hideArticle(actor.user_id, id);
  }

  @Post('articles/:id/less-like-this')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Negative signal',
    description:
      'Cools the article and its topics for 60 days; the feed stops scoring them up.',
  })
  lessLike(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.preferences.lessLikeArticle({
      user_id: actor.user_id,
      article_id: id,
      reason_code: 'not_relevant',
    });
  }

  @Post('articles/:id/feedback')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Helpful / not helpful, with a reason code — no free text',
  })
  feedback(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContentFeedbackDto,
  ) {
    // The five choices split in two: helpful/not helpful is a rating on the
    // article, the other three mean "show me less of this" and carry a reason.
    if (dto.feedback === 'HELPFUL' || dto.feedback === 'NOT_HELPFUL') {
      return this.preferences.feedback({
        user_id: actor.user_id,
        article_id: id,
        helpful: dto.feedback === 'HELPFUL',
      });
    }
    return this.preferences.lessLikeArticle({
      user_id: actor.user_id,
      article_id: dto.target_id ?? id,
      reason_code: dto.feedback.toLowerCase(),
    });
  }

  @Get('saved')
  @ApiOperation({
    summary: 'What this reader saved, with the article behind each row',
    description:
      'A saved list is a screen, not a table: each row carries the title, summary and cover of the article ' +
      'it points at, and `article: null` when that content is no longer published, so the entry can be shown ' +
      'as unavailable instead of vanishing.',
  })
  saved(@AuthUser() actor: AuthenticatedUser) {
    return this.preferences.listWithArticles(actor.user_id, 'SAVED');
  }

  @Get('preferences')
  @ApiOperation({
    summary: "The reader's own content preferences",
    description:
      "Settings plus every saved / hidden / less-like signal the ranking currently uses, with the TTL each one carries. This is the whole of what the backend knows about this reader's content taste — the app never has to reconstruct it from interaction rows.",
  })
  myPreferences(@AuthUser() actor: AuthenticatedUser) {
    return this.preferences.preferencesFor(actor.user_id);
  }

  @Put('preferences')
  @HttpCode(200)
  @ApiOperation({
    summary: "Replace the reader's personalisation settings",
    description:
      'The same fields as POST /content/settings — personalisation opt-out and the two frequency caps — under the preferences route name. Values are validated and clamped in the backend; the ranking reads them on the next request, so this call changes what the feed does rather than only what the app displays.',
  })
  replacePreferences(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateContentSettingsDto,
  ) {
    return this.preferences.updateSettings(actor.user_id, dto);
  }

  @Get('settings')
  settings(@AuthUser() actor: AuthenticatedUser) {
    return this.preferences.settingsFor(actor.user_id);
  }

  @Post('settings')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Personalisation opt-out and frequency-cap preferences',
  })
  updateSettings(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateContentSettingsDto,
  ) {
    return this.preferences.updateSettings(actor.user_id, dto);
  }

  @Get('journeys')
  @ApiOperation({
    summary: 'Published journeys with this reader’s place in each',
    description:
      'The reader’s journey shelf: every published journey, its step count, and when the reader has ' +
      'started it, the enrolment status and how many steps are done. No targeting is applied — journeys ' +
      'are offered because an editor published them, and what a reader is eligible for is decided where ' +
      'audience rules live, not here.',
  })
  journeyShelf(@AuthUser() actor: AuthenticatedUser) {
    return this.journeys.listForUser(actor.user_id);
  }

  @Get('journeys/active')
  activeJourneys(@AuthUser() actor: AuthenticatedUser) {
    return this.journeys.activeForUser(actor.user_id);
  }

  @Get('journeys/:id')
  @ApiOperation({
    summary: 'A published journey, its steps, and this reader’s place in it',
    description:
      'The reader view the app opens from an article slot: step titles, day offsets, the linked article, ' +
      'and which step is due against the reader’s own anchor date. A journey that is not published answers ' +
      '404, the same way an out-of-audience article does.',
  })
  journey(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.journeys.viewForUser(actor.user_id, id);
  }

  @Post('journeys/:id/start')
  @HttpCode(201)
  startJourney(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.journeys.start({ user_id: actor.user_id, journey_id: id });
  }

  @Post('journeys/progress')
  @HttpCode(200)
  completeStep(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CompleteJourneyStepDto,
  ) {
    return this.journeys.completeStep({ user_id: actor.user_id, ...dto });
  }
}
