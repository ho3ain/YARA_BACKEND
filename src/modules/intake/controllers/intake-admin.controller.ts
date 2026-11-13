import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CreateClinicalRuleDto,
  CreateGovernanceTopicDto,
  CreateQuestionDto,
  CreateQuestionnaireDto,
  ExecuteRetentionSweepDto,
  GovernanceSubmitDto,
  PlaceLegalHoldDto,
  PublishGovernanceDto,
  ReleaseLegalHoldDto,
  RuleAstPreviewDto,
  StatusReasonDto,
  UpdateClinicalRuleDto,
  UpdateGovernanceTopicDto,
  UpdateQuestionDto,
  UpdateQuestionnaireDto,
  UpsertRetentionPolicyDto,
  UpsertSupportedCountryDto,
} from '../dto/intake.dto';
import { ClinicalAiBoundaryService } from '../services/clinical-rule-engine.service';
import { IntakeGovernanceService } from '../services/intake-governance.service';
import { RetentionGovernanceService } from '../services/retention-governance.service';

@ApiTags('admin-intake')
@ApiBearerAuth('bearer')
@Controller('admin/intake')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class IntakeAdminController {
  constructor(
    private readonly governance: IntakeGovernanceService,
    private readonly retention: RetentionGovernanceService,
    private readonly aiBoundary: ClinicalAiBoundaryService,
  ) {}

  /* ── Question Bank ────────────────────────────────────────────────── */
  @Get('questions')
  @Permissions('intake.question.manage')
  @ApiOperation({
    summary: 'List all question bank items and versions with search/filters',
  })
  listQuestions(
    @AuthUser() actor: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('clinical_category') clinicalCategory?: string,
    @Query('question_type') questionType?: string,
    @Query('sensitivity_level') sensitivityLevel?: string,
  ) {
    return this.governance.listQuestions(actor, {
      status,
      search,
      clinical_category: clinicalCategory,
      question_type: questionType,
      sensitivity_level: sensitivityLevel,
    });
  }

  @Post('questions')
  @Permissions('intake.question.manage')
  @ApiOperation({ summary: 'Create a new draft question in the Question Bank' })
  createQuestion(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateQuestionDto,
  ) {
    return this.governance.createQuestion(actor, dto);
  }

  @Patch('questions/:id')
  @Permissions('intake.question.manage')
  @ApiOperation({ summary: 'Update a draft or changes-requested question' })
  updateQuestion(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateQuestionDto,
  ) {
    return this.governance.updateQuestion(actor, id, dto);
  }

  @Post('questions/:id/new-version')
  @Permissions('intake.question.manage')
  @ApiOperation({
    summary: 'Branch a new DRAFT version from an existing question',
  })
  branchQuestion(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.governance.createNewQuestionVersion(actor, id);
  }

  @Post('questions/:id/duplicate')
  @Permissions('intake.question.manage')
  @ApiOperation({
    summary: 'Duplicate an existing question into a new DRAFT key',
  })
  duplicateQuestion(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.governance.duplicateQuestion(actor, id);
  }

  @Post('questions/:id/submit')
  @Permissions('intake.question.manage')
  @ApiOperation({ summary: 'Submit question draft for clinical review' })
  submitQuestion(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GovernanceSubmitDto,
  ) {
    return this.governance.submitEntityForReview(actor, 'QUESTION', id, dto);
  }

  @Post('questions/:id/publish')
  @Permissions('intake.governance.publish')
  @ApiOperation({
    summary: 'Publish clinically approved question (SoD enforced)',
  })
  publishQuestion(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishGovernanceDto,
  ) {
    return this.governance.publishEntity(actor, 'QUESTION', id, dto);
  }

  @Post('questions/:id/deprecate')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Deprecate question version cleanly' })
  deprecateQuestion(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.governance.transitionStatus(
      actor,
      'QUESTION',
      id,
      'DEPRECATED',
      dto,
    );
  }

  /* ── Questionnaires ───────────────────────────────────────────────── */
  @Get('questionnaires')
  @Permissions('intake.questionnaire.manage')
  @ApiOperation({ summary: 'List all questionnaire schemas and items' })
  listQuestionnaires(
    @AuthUser() actor: AuthenticatedUser,
    @Query('status') status?: string,
  ) {
    return this.governance.listQuestionnaires(actor, status);
  }

  @Post('questionnaires')
  @Permissions('intake.questionnaire.manage')
  @ApiOperation({ summary: 'Create a new draft clinical questionnaire' })
  createQuestionnaire(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateQuestionnaireDto,
  ) {
    return this.governance.createQuestionnaire(actor, dto);
  }

  @Patch('questionnaires/:id')
  @Permissions('intake.questionnaire.manage')
  @ApiOperation({ summary: 'Update draft questionnaire metadata and items' })
  updateQuestionnaire(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateQuestionnaireDto,
  ) {
    return this.governance.updateQuestionnaire(actor, id, dto);
  }

  @Post('questionnaires/:id/new-version')
  @Permissions('intake.questionnaire.manage')
  @ApiOperation({ summary: 'Create a new DRAFT version of a questionnaire' })
  branchQuestionnaire(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.governance.createNewQuestionnaireVersion(actor, id);
  }

  @Post('questionnaires/:id/submit')
  @Permissions('intake.questionnaire.manage')
  @ApiOperation({ summary: 'Submit questionnaire draft for clinical review' })
  submitQuestionnaire(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GovernanceSubmitDto,
  ) {
    return this.governance.submitEntityForReview(
      actor,
      'QUESTIONNAIRE',
      id,
      dto,
    );
  }

  @Post('questionnaires/:id/publish')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Publish clinically approved questionnaire' })
  publishQuestionnaire(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishGovernanceDto,
  ) {
    return this.governance.publishEntity(actor, 'QUESTIONNAIRE', id, dto);
  }

  @Post('questionnaires/:id/suspend')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Suspend questionnaire version immediately' })
  suspendQuestionnaire(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.governance.transitionStatus(
      actor,
      'QUESTIONNAIRE',
      id,
      'SUSPENDED',
      dto,
    );
  }

  @Post('questionnaires/:id/deprecate')
  @Permissions('intake.governance.publish')
  @ApiOperation({
    summary: 'Deprecate questionnaire version while preserving pinned sessions',
  })
  deprecateQuestionnaire(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.governance.transitionStatus(
      actor,
      'QUESTIONNAIRE',
      id,
      'DEPRECATED',
      dto,
    );
  }

  /* ── Deterministic Clinical Rules ─────────────────────────────────── */
  @Get('rules')
  @Permissions('intake.rule.manage')
  @ApiOperation({ summary: 'List deterministic clinical rules' })
  listRules(
    @AuthUser() actor: AuthenticatedUser,
    @Query('questionnaire_id') questionnaireId?: string,
  ) {
    return this.governance.listRules(actor, questionnaireId);
  }

  @Post('rules')
  @Permissions('intake.rule.manage')
  @ApiOperation({ summary: 'Create a deterministic rule (AST validated)' })
  createRule(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateClinicalRuleDto,
  ) {
    return this.governance.createRule(actor, dto);
  }

  @Patch('rules/:id')
  @Permissions('intake.rule.manage')
  @ApiOperation({ summary: 'Update draft deterministic rule' })
  updateRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClinicalRuleDto,
  ) {
    return this.governance.updateRule(actor, id, dto);
  }

  @Post('rules/preview')
  @Permissions('intake.rule.manage')
  @ApiOperation({
    summary:
      'Validate rule AST, detect circular dependencies/conflicts, and evaluate against sample answers',
  })
  previewRuleAst(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: RuleAstPreviewDto,
  ) {
    return this.governance.previewRuleAst(actor, dto);
  }

  @Post('rules/:id/submit')
  @Permissions('intake.rule.manage')
  @ApiOperation({ summary: 'Submit clinical rule for review' })
  submitRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GovernanceSubmitDto,
  ) {
    return this.governance.submitEntityForReview(actor, 'RULE', id, dto);
  }

  @Post('rules/:id/new-version')
  @Permissions('intake.rule.manage')
  @ApiOperation({
    summary: 'Create a new DRAFT version from an existing clinical rule',
  })
  branchRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.governance.createNewRuleVersion(actor, id);
  }

  @Post('rules/:id/publish')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Publish clinically approved rule' })
  publishRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishGovernanceDto,
  ) {
    return this.governance.publishEntity(actor, 'RULE', id, dto);
  }

  @Post('rules/:id/suspend')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Suspend deterministic clinical rule immediately' })
  suspendRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.governance.transitionStatus(
      actor,
      'RULE',
      id,
      'SUSPENDED',
      dto,
    );
  }

  @Post('rules/:id/deprecate')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Deprecate deterministic clinical rule' })
  deprecateRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.governance.transitionStatus(
      actor,
      'RULE',
      id,
      'DEPRECATED',
      dto,
    );
  }

  @Post('rules/:id/archive')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Archive deterministic clinical rule cleanly' })
  archiveRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.governance.transitionStatus(actor, 'RULE', id, 'ARCHIVED', dto);
  }

  /* ── Topic Governance ─────────────────────────────────────────────── */
  @Get('topics')
  @Permissions('intake.topic.manage')
  @ApiOperation({ summary: 'List all service topics with governance metadata' })
  listTopics(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listGovernanceTopics(actor);
  }

  @Post('topics')
  @Permissions('intake.topic.manage')
  @ApiOperation({ summary: 'Create a new draft consultation topic' })
  createTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateGovernanceTopicDto,
  ) {
    return this.governance.createGovernanceTopic(actor, dto);
  }

  @Post('topics/:id/new-version')
  @Permissions('intake.topic.manage')
  @ApiOperation({
    summary: 'Create a new DRAFT version from an existing topic',
  })
  branchTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.governance.createNewTopicVersion(actor, id);
  }

  @Patch('topics/:id')
  @Permissions('intake.topic.manage')
  @ApiOperation({ summary: 'Update a draft consultation topic' })
  updateTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGovernanceTopicDto,
  ) {
    return this.governance.updateGovernanceTopic(actor, id, dto);
  }

  @Post('topics/:id/submit')
  @Permissions('intake.topic.manage')
  @ApiOperation({ summary: 'Submit topic draft for clinical review' })
  submitTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GovernanceSubmitDto,
  ) {
    return this.governance.submitEntityForReview(actor, 'TOPIC', id, dto);
  }

  @Post('topics/:id/publish')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Publish clinically approved topic' })
  publishTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishGovernanceDto,
  ) {
    return this.governance.publishEntity(actor, 'TOPIC', id, dto);
  }

  @Post('topics/:id/deprecate')
  @Permissions('intake.governance.publish')
  @ApiOperation({ summary: 'Deprecate topic cleanly' })
  deprecateTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.governance.transitionStatus(
      actor,
      'TOPIC',
      id,
      'DEPRECATED',
      dto,
    );
  }

  /* ── Governance Overview, Audit, Country Catalog & Retention ──────── */
  @Get('governance/overview')
  @Permissions('intake.audit.read')
  @ApiOperation({
    summary:
      'Centralized approval dashboard across questions, questionnaires, rules, and topics',
  })
  governanceOverview(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.getGovernanceOverview(actor);
  }

  @Get('governance/events')
  @Permissions('intake.audit.read')
  @ApiOperation({ summary: 'Inspect immutable governance transition events' })
  listEvents(
    @AuthUser() actor: AuthenticatedUser,
    @Query('entity_type')
    entityType?: 'QUESTION' | 'QUESTIONNAIRE' | 'RULE' | 'TOPIC',
    @Query('entity_id') entityId?: string,
  ) {
    return this.governance.listGovernanceEvents(actor, entityType, entityId);
  }

  @Get('countries')
  @Permissions('intake.topic.manage')
  @ApiOperation({ summary: 'List all supported country configurations' })
  listCountries(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listSupportedCountriesAdmin(actor);
  }

  @Put('countries/:code')
  @Permissions('intake.topic.manage')
  @ApiOperation({
    summary: 'Create or update supported country entry & availability notice',
  })
  upsertCountry(
    @AuthUser() actor: AuthenticatedUser,
    @Param('code') code: string,
    @Body() dto: UpsertSupportedCountryDto,
  ) {
    return this.governance.upsertSupportedCountry(actor, code, dto);
  }

  @Get('retention/policies')
  @Permissions('intake.retention.manage')
  @ApiOperation({ summary: 'List configured retention policies' })
  listRetentionPolicies(@AuthUser() actor: AuthenticatedUser) {
    return this.retention.listPolicies(actor);
  }

  @Post('retention/policies')
  @Permissions('intake.retention.manage')
  @ApiOperation({
    summary:
      'Create or update draft retention policy (requires independent approval before activation)',
  })
  upsertRetentionPolicy(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpsertRetentionPolicyDto,
  ) {
    return this.retention.upsertPolicy(actor, dto);
  }

  @Post('retention/policies/:id/approve')
  @Permissions('intake.retention.manage')
  @ApiOperation({
    summary:
      'Independently approve and activate a retention policy (SoD: approver != creator)',
  })
  approveRetentionPolicy(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body('activate') activate?: boolean,
  ) {
    return this.retention.approveAndActivatePolicy(
      actor,
      id,
      activate !== false,
    );
  }

  @Post('retention/policies/:id/active')
  @Permissions('intake.retention.manage')
  @ApiOperation({
    summary: 'Enable or pause an already approved retention policy',
  })
  toggleRetentionPolicy(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body('active') active: boolean,
  ) {
    return this.retention.setPolicyActive(actor, id, Boolean(active));
  }

  @Get('retention/legal-holds')
  @Permissions('intake.retention.manage')
  @ApiOperation({ summary: 'List retention legal holds' })
  listLegalHolds(
    @AuthUser() actor: AuthenticatedUser,
    @Query('status') status?: 'ACTIVE' | 'RELEASED',
  ) {
    return this.retention.listLegalHolds(actor, status);
  }

  @Post('retention/legal-holds')
  @Permissions('intake.retention.manage')
  @ApiOperation({ summary: 'Place a legal hold blocking archival/deletion' })
  placeLegalHold(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: PlaceLegalHoldDto,
  ) {
    return this.retention.placeLegalHold(actor, dto);
  }

  @Post('retention/legal-holds/:id/release')
  @Permissions('intake.retention.manage')
  @ApiOperation({ summary: 'Release an active retention legal hold' })
  releaseLegalHold(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReleaseLegalHoldDto,
  ) {
    return this.retention.releaseLegalHold(actor, id, dto);
  }

  @Post('retention/execute')
  @Permissions('intake.retention.manage')
  @ApiOperation({
    summary:
      'Run dry-run evaluation or controlled retention execution across approved policies',
  })
  executeRetentionSweep(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ExecuteRetentionSweepDto,
  ) {
    return this.retention.executeManualSweep(actor, dto);
  }

  @Get('retention/events')
  @Permissions('intake.retention.manage')
  @ApiOperation({
    summary: 'Inspect canonical MedicalAuditLog entries for retention engine',
  })
  listRetentionEvents(@AuthUser() actor: AuthenticatedUser) {
    return this.retention.listRetentionAuditEvents(actor);
  }

  @Get('ai-boundary/status')
  @Permissions('intake.audit.read')
  @ApiOperation({ summary: 'Inspect deterministic-only AI lock boundary' })
  aiStatus() {
    return this.aiBoundary.status();
  }
}
