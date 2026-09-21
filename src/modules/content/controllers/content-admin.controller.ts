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
import {
  AttachProductDto,
  ChangeArticleStatusDto,
  CreateArticleDto,
  EstimateAudienceRuleDto,
  PreviewArticleDto,
  ScheduleArticleDto,
  UpdateArticleDto,
  UpsertActionDto,
  UpsertAudienceRuleDto,
  UpsertSlotDto,
} from '../dto/content-admin.dto';
import {
  CreateJourneyDto,
  CreateJourneyStepDto,
} from '../dto/content-journey.dto';
import {
  CreateGoalDto,
  CreateStageDto,
  CreateTagDto,
  CreateTopicDto,
  UpdateTopicDto,
} from '../dto/content-taxonomy.dto';
import { ContentArticleStatus } from '../enums/content-status.enum';
import { ContentArticleService } from '../services/content-article.service';
import { ContentAudienceEstimateService } from '../services/content-audience-estimate.service';
import { ContentAudienceRuleService } from '../services/content-audience-rule.service';
import { ContentFeedService } from '../services/content-feed.service';
import { ContentInteractionService } from '../services/content-interaction.service';
import { ContentJourneyService } from '../services/content-journey.service';
import { ContentProductService } from '../services/content-product.service';
import { ContentPublicationScheduler } from '../services/content-publication.scheduler';
import { ContentSlotService } from '../services/content-slot.service';
import { ContentRankingService } from '../services/content-ranking.service';
import { UpdateRankingConfigDto } from '../dto/content-admin.dto';
import { ContentTaxonomyService } from '../services/content-taxonomy.service';

/**
 * The admin surface for content.
 *
 * Every route here is `@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)` and is authorized before it reads
 * anything — the content platform is the one part of the system where an editor
 * legitimately asks "which readers match this rule", so the answer is capped at a
 * count plus a per-role breakdown and is throttled, and no route on this
 * controller can return a user id, a phone number or a clinical value. Audience
 * estimates are the only aggregate that leaves, and they leave as numbers.
 *
 * The controller holds no policy of its own: publishing rules, the quality gate,
 * slot limits and the per-kind target checks all live in the services so that a
 * future web CMS or import job cannot bypass them.
 */
@ApiTags('content-admin')
@Controller('content/admin')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ContentAdminController {
  constructor(
    private readonly articles: ContentArticleService,
    private readonly feed: ContentFeedService,
    private readonly rules: ContentAudienceRuleService,
    private readonly estimates: ContentAudienceEstimateService,
    private readonly slots: ContentSlotService,
    private readonly products: ContentProductService,
    private readonly interactions: ContentInteractionService,
    private readonly taxonomy: ContentTaxonomyService,
    private readonly journeys: ContentJourneyService,
    private readonly publication: ContentPublicationScheduler,
    private readonly ranking: ContentRankingService,
  ) {}

  // ---------------------------------------------------------------- articles

  @Get('articles')
  @ApiOperation({
    summary: 'List with status/topic/language filters and sorting',
  })
  list(
    @Query('status') status?: string,
    @Query('topic_id') topicId?: string,
    @Query('language') language?: string,
    @Query('search') search?: string,
    @Query('sort') sort?: 'published_at' | 'updated_at' | 'title',
    @Query('order') order?: 'ASC' | 'DESC',
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.articles.list({
      ...(status ? { status: status as ContentArticleStatus } : {}),
      ...(topicId ? { topic_id: topicId } : {}),
      ...(language ? { language } : {}),
      ...(search ? { search } : {}),
      ...(sort ? { sort } : {}),
      ...(order ? { order } : {}),
      ...(page ? { page: Number(page) } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
    });
  }

  @Post('articles')
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a DRAFT with its links and sources' })
  create(@AuthUser() actor: AuthenticatedUser, @Body() dto: CreateArticleDto) {
    return this.articles.create({
      ...dto,
      body: dto.body ?? '',
      links: dto.links ?? {},
      actor_user_id: actor.user_id,
    });
  }

  @Get('articles/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.articles
      .findOneOrFail(id)
      .then((article) => this.articles.assemble(article));
  }

  @Post('articles/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Update content or links (published bodies are locked)',
  })
  update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateArticleDto,
  ) {
    return this.articles.update(
      id,
      { ...dto, links: dto.links },
      actor.user_id,
    );
  }

  @Post('articles/:id/status')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move along the workflow',
    description:
      'Transitions are enforced (no skipping review), and `→ PUBLISHED` is refused unless the quality gate passes.',
  })
  status(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeArticleStatusDto,
  ) {
    return this.articles.changeStatus({
      article_id: id,
      to: dto.to as ContentArticleStatus,
      note: dto.note,
      actor_user_id: actor.user_id,
      // The publish gate refuses a medication article until a reviewer signs it off;
      // this is the only door through which that sign-off arrives.
      safety_review: dto.safety_review === true,
    });
  }

  @Post('articles/:id/schedule')
  @HttpCode(200)
  @ApiOperation({ summary: 'Queue a publication time for the sweep' })
  schedule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScheduleArticleDto,
  ) {
    return this.articles.schedule({
      article_id: id,
      scheduled_at: dto.scheduled_at,
      actor_user_id: actor.user_id,
      safety_review: dto.safety_review === true,
    });
  }

  @Post('articles/:id/quality-gate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Run the publish gate without changing anything' })
  gate(@Param('id', ParseUUIDPipe) id: string) {
    return this.articles
      .findOneOrFail(id)
      .then((article) => this.articles.evaluateGate(article));
  }

  @Post('publications/run')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Promote due scheduled articles now',
    description:
      'The same code path the 10-minute cron runs, for ops and for tests.',
  })
  runPublications() {
    return this.publication.publishDue();
  }

  // ----------------------------------------------------- audience & targeting

  @Get('articles/:id/audience-rules')
  @ApiOperation({
    summary: "The article's own rules plus the segment it inherits",
    description:
      'Entries derived from a segment are labelled `segment:<id>` so a reviewer can see which part of an audience came from a shared definition and which was written for this article.',
  })
  rulesFor(@Param('id', ParseUUIDPipe) id: string) {
    return this.rules.listForSubject('CONTENT_ARTICLE', id);
  }

  @Post('articles/:id/audience-rules')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Create or edit an INCLUDE/EXCLUDE rule, with its estimate',
    description:
      'The body is a nested AND/OR/NOT tree over the supported facts. Raw SQL is not accepted in any form, and every fact id is validated against the table that owns it.',
  })
  upsertRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertAudienceRuleDto,
  ) {
    return this.rules.upsert({
      subject_type: 'CONTENT_ARTICLE',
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

  @Post('audience-rules/validate')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Validate a rule tree without writing it',
    description:
      "The Visual Rule Builder's check button: structure, the nesting and predicate budgets, the query-complexity budget and whether every referenced id exists. It creates nothing and touches no reader, so it is the cheap call; the count is a separate, throttled endpoint.",
  })
  validateRule(@Body() dto: EstimateAudienceRuleDto) {
    return this.rules.dryRun(dto.rule);
  }

  @Get('ranking-config')
  @ApiOperation({
    summary: 'The ranking configuration in force, including the slot ceiling',
  })
  rankingConfig() {
    return this.ranking.describeConfig();
  }

  @Post('ranking-config')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change weights, diversity axes, cooldowns or the slot ceiling',
    description:
      'Bounds are enforced here and the product weight stays clamped no matter what is stored, so a configuration edit cannot turn the feed into a shop window. The previous value is written to the audit trail.',
  })
  updateRankingConfig(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateRankingConfigDto,
  ) {
    return this.ranking.updateConfig({ ...dto, actor_user_id: actor.user_id });
  }

  @Delete('audience-rules/:rule_id')
  @HttpCode(200)
  removeRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('rule_id', ParseUUIDPipe) ruleId: string,
  ) {
    return this.rules.remove(ruleId, actor.user_id);
  }

  @Post('audience-rules/estimate')
  @HttpCode(200)
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Audience size for an unsaved rule',
    description:
      'Count and role breakdown only. Throttled hard: it is the one endpoint that asks "how many people match", and a phone number or user list is never the answer.',
  })
  estimate(@Body() dto: EstimateAudienceRuleDto) {
    return this.estimates.estimateRule(dto.rule);
  }

  @Get('articles/:id/audience-estimate')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  estimateForArticle(@Param('id', ParseUUIDPipe) id: string) {
    return this.rules.listForSubject('CONTENT_ARTICLE', id).then((rows) =>
      Promise.all(
        rows.map(async (row) => ({
          row_id: row.id,
          name: row.name,
          estimate: await this.estimates.estimateForRuleRow(row),
        })),
      ),
    );
  }

  @Post('articles/:id/preview-as-user')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Preview as a specific reader, without publishing',
    description:
      "Returns the eligibility verdict, which rules matched or excluded, reason codes and the gate — not the reader's clinical rows.",
  })
  preview(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PreviewArticleDto,
  ) {
    if (!body?.user_id) {
      return this.feed.forUser({
        user_id: actor.user_id,
        role: actor.role,
        limit: 5,
      });
    }
    return this.articles.previewForUser(id, body.user_id);
  }

  // ------------------------------------------------------------------- slots

  @Get('articles/:id/slots')
  slotsFor(@Param('id', ParseUUIDPipe) id: string) {
    return this.slots.listForArticle(id);
  }

  @Post('articles/:id/slots')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Attach an action to a position (max 3 active per article)',
  })
  upsertSlot(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertSlotDto,
  ) {
    return this.slots.upsert({
      article_id: id,
      slot_id: dto.slot_id,
      action_id: dto.action_id,
      position: dto.position,
      sort_order: dto.sort_order,
      display_condition: dto.display_condition,
      fallback_action_id: dto.fallback_action_id,
      required: dto.required,
      enabled: dto.enabled,
      actor_user_id: actor.user_id,
    });
  }

  @Delete('slots/:slot_id')
  @HttpCode(200)
  removeSlot(
    @AuthUser() actor: AuthenticatedUser,
    @Param('slot_id', ParseUUIDPipe) slotId: string,
  ) {
    return this.slots.remove(slotId, actor.user_id);
  }

  @Get('actions')
  actions() {
    return this.slots.listActions();
  }

  @Post('actions')
  @HttpCode(201)
  @ApiOperation({ summary: 'Define a reusable content action' })
  createAction(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpsertActionDto,
  ) {
    return this.slots.createAction({ ...dto, actor_user_id: actor.user_id });
  }

  // ----------------------------------------------------------- product links

  @Get('articles/:id/products')
  productsFor(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.listForArticle(id);
  }

  @Post('articles/:id/products')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Attach a real medication as the product context',
    description:
      'The id must exist in the medication catalogue; eligibility is then recomputed from live stock.',
  })
  attachProduct(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachProductDto,
  ) {
    return this.products.attach({
      article_id: id,
      medication_id: dto.medication_id,
      slot_id: dto.slot_id,
      sort_order: dto.sort_order,
      enabled: dto.enabled,
      actor_user_id: actor.user_id,
    });
  }

  @Delete('products/:product_id')
  @HttpCode(200)
  removeProduct(
    @AuthUser() actor: AuthenticatedUser,
    @Param('product_id', ParseUUIDPipe) productId: string,
  ) {
    return this.products.remove(productId, actor.user_id);
  }

  // ---------------------------------------------------------------- taxonomy

  @Get('taxonomy/limits')
  limits() {
    return this.taxonomy.limits();
  }

  @Get('topics')
  topics() {
    return this.taxonomy.listTopics();
  }

  @Post('topics')
  @HttpCode(201)
  createTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateTopicDto,
  ) {
    return this.taxonomy.createTopic({ ...dto, actor_user_id: actor.user_id });
  }

  @Post('topics/:id')
  @HttpCode(200)
  updateTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTopicDto,
  ) {
    return this.taxonomy.updateTopic({
      id,
      ...dto,
      actor_user_id: actor.user_id,
    });
  }

  @Delete('topics/:id')
  @HttpCode(200)
  removeTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.taxonomy.removeTopic(id, actor.user_id);
  }

  @Get('tags')
  tags() {
    return this.taxonomy.listTags();
  }

  @Post('tags')
  @HttpCode(201)
  createTag(@AuthUser() actor: AuthenticatedUser, @Body() dto: CreateTagDto) {
    return this.taxonomy.createTag({ ...dto, actor_user_id: actor.user_id });
  }

  @Get('health-goals')
  goals() {
    return this.taxonomy.listGoals();
  }

  @Post('health-goals')
  @HttpCode(201)
  createGoal(@AuthUser() actor: AuthenticatedUser, @Body() dto: CreateGoalDto) {
    return this.taxonomy.createGoal({ ...dto, actor_user_id: actor.user_id });
  }

  @Get('treatment-stages')
  stages() {
    return this.taxonomy.listStages();
  }

  @Post('treatment-stages')
  @HttpCode(201)
  createStage(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateStageDto,
  ) {
    return this.taxonomy.createStage({ ...dto, actor_user_id: actor.user_id });
  }

  // --------------------------------------------------------------- journeys

  @Get('journeys')
  journeysList() {
    return this.journeys.listJourneys();
  }

  @Post('journeys')
  @HttpCode(201)
  createJourney(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateJourneyDto,
  ) {
    return this.journeys.create({ ...dto, actor_user_id: actor.user_id });
  }

  @Get('journeys/:id')
  journeyDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.journeys.detail(id);
  }

  @Post('journeys/:id/steps')
  @HttpCode(201)
  addJourneyStep(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateJourneyStepDto,
  ) {
    return this.journeys.addStep({
      journey_id: id,
      ...dto,
      actor_user_id: actor.user_id,
    });
  }

  @Post('journeys/:id/publish')
  @HttpCode(200)
  publishJourney(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.journeys.publish(id, actor.user_id);
  }

  // ------------------------------------------------------------ read-only QA

  /**
   * OPS-090 — the ONLY additive backend surface of Phase 9 (explicitly
   * permitted): read the article's existing AuditService rows. Admin-only
   * via this controller's class guard; strictly article-scoped; no new
   * entity/table and no panel-side audit writes.
   */
  @Get('articles/:id/audit')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'The article audit trail - the existing AuditService rows for this article only (create/update/status:*/schedule), newest first, bounded to 100',
  })
  auditTrail(@Param('id', ParseUUIDPipe) id: string) {
    return this.articles.auditTrail(id);
  }

  @Get('articles/:id/analytics')
  @ApiOperation({
    summary: 'Volume counts per interaction kind for one article',
  })
  analytics(@Param('id', ParseUUIDPipe) id: string) {
    return this.interactions.summaryForArticle(id);
  }
}
