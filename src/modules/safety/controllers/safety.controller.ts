import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Permissions } from '../../auth/decorators/permissions.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  CreateSafetyFollowupDto,
  CreateSafetyIncidentDto,
  CreateSafetyProtocolDto,
  CreateSafetyRuleDto,
  EvaluateSafetyDto,
  ReportInSessionDeteriorationDto,
  ReportSafetyComplaintDto,
  ResolveSafetyEscalationDto,
  RespondSafetyFollowupDto,
  SafetyGovernanceReasonDto,
  SafetyGovernanceReviewDecisionDto,
  UpdateSafetyIncidentDto,
  UpdateSafetyPolicyDto,
  UpdateSafetyProtocolDto,
  UpdateSafetyRuleDto,
  ValidateSafetyProtocolDto,
  ValidateSafetyRuleDto,
} from '../dto/safety.dto';
import { SafetyEvaluatorService } from '../services/safety-evaluator.service';
import { SafetyGovernanceService } from '../services/safety-governance.service';

@ApiTags('safety')
@ApiBearerAuth('bearer')
@Controller('safety')
@UseGuards(JwtAccessGuard, RolesGuard)
export class SafetyController {
  constructor(
    private readonly evaluator: SafetyEvaluatorService,
    private readonly governance: SafetyGovernanceService,
  ) {}

  @Get('pre-intake-guidance')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPPORT,
  )
  @ApiOperation({
    summary:
      'Pre-Intake Safety control: 115 emergency warnings, Iran scope, conservative missing-data notice, and 7-control lifecycle map',
  })
  getPreIntakeGuidance() {
    return this.governance.getPreIntakeGuidance();
  }

  @Get('policy')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPPORT,
  )
  @ApiOperation({
    summary:
      'Active deterministic Phase 3 safety policy (Iran active jurisdiction, AI disabled)',
  })
  getPolicy() {
    return this.governance.getPublicPolicy();
  }

  @Post('evaluate')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER)
  @ApiOperation({
    summary:
      'Run 7-layer deterministic safety evaluation and persist immutable SafetyAssessment',
  })
  evaluate(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: EvaluateSafetyDto,
  ) {
    return this.evaluator.evaluateStandalone(actor, dto);
  }

  @Get('assessments/:assessmentId')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPPORT,
  )
  @ApiOperation({
    summary:
      'Fetch SafetyAssessment with 7-layer evaluation results (owner or authorized safety ops)',
  })
  getAssessment(
    @AuthUser() actor: AuthenticatedUser,
    @Param('assessmentId', new ParseUUIDPipe()) assessmentId: string,
  ) {
    return this.evaluator.getAssessment(actor, assessmentId);
  }

  // ── Policy Management ────────────────────────────────────────────────
  @Get('policies/history')
  @UseGuards(PermissionGuard)
  @Permissions('safety.policy.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  listPolicyHistory(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listPolicyHistory(actor);
  }

  @Post('policies')
  @UseGuards(PermissionGuard)
  @Permissions('safety.policy.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  updatePolicy(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateSafetyPolicyDto,
  ) {
    return this.governance.updateSafetyPolicy(actor, dto);
  }

  // ── Protocols Governance (12 Clinical Categories + SoD) ──────────────
  @Get('protocols')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.governance.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  listProtocols(
    @AuthUser() actor: AuthenticatedUser,
    @Query('status') status?: string,
  ) {
    return this.governance.listProtocols(actor, status);
  }

  @Post('protocols')
  @UseGuards(PermissionGuard)
  @Permissions('safety.protocol.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  createProtocol(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateSafetyProtocolDto,
  ) {
    return this.governance.createProtocolDraft(actor, dto);
  }

  @Patch('protocols/:protocolId')
  @UseGuards(PermissionGuard)
  @Permissions('safety.protocol.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  updateProtocol(
    @AuthUser() actor: AuthenticatedUser,
    @Param('protocolId', new ParseUUIDPipe()) protocolId: string,
    @Body() dto: UpdateSafetyProtocolDto,
  ) {
    return this.governance.updateProtocolDraft(actor, protocolId, dto);
  }

  @Post('protocols/:protocolId/submit')
  @UseGuards(PermissionGuard)
  @Permissions('safety.protocol.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  submitProtocol(
    @AuthUser() actor: AuthenticatedUser,
    @Param('protocolId', new ParseUUIDPipe()) protocolId: string,
  ) {
    return this.governance.submitProtocolForReview(actor, protocolId);
  }

  @Post('protocols/:protocolId/claim-review')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.clinical.review')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.SUPER_ADMIN)
  claimProtocolReview(
    @AuthUser() actor: AuthenticatedUser,
    @Param('protocolId', new ParseUUIDPipe()) protocolId: string,
  ) {
    return this.governance.claimProtocolReview(actor, protocolId);
  }

  @Post('protocols/:protocolId/review-decision')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.clinical.approve')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.SUPER_ADMIN)
  decideProtocolReview(
    @AuthUser() actor: AuthenticatedUser,
    @Param('protocolId', new ParseUUIDPipe()) protocolId: string,
    @Body() dto: SafetyGovernanceReviewDecisionDto,
  ) {
    return this.governance.decideProtocolReview(actor, protocolId, dto);
  }

  @Post('protocols/:protocolId/publish')
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.publish')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  publishProtocol(
    @AuthUser() actor: AuthenticatedUser,
    @Param('protocolId', new ParseUUIDPipe()) protocolId: string,
  ) {
    return this.governance.publishProtocol(actor, protocolId);
  }

  // ── Safety Rules Governance (7-Layer Deterministic AST + SoD) ────────
  @Get('rules')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.governance.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  listRules(
    @AuthUser() actor: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('layer') layer?: string,
  ) {
    return this.governance.listRules(actor, status, layer);
  }

  @Post('rules')
  @UseGuards(PermissionGuard)
  @Permissions('safety.rule.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  createRule(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateSafetyRuleDto,
  ) {
    return this.governance.createRuleDraft(actor, dto);
  }

  @Patch('rules/:ruleId')
  @UseGuards(PermissionGuard)
  @Permissions('safety.rule.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  updateRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() dto: UpdateSafetyRuleDto,
  ) {
    return this.governance.updateRuleDraft(actor, ruleId, dto);
  }

  @Post('rules/:ruleId/submit')
  @UseGuards(PermissionGuard)
  @Permissions('safety.rule.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  submitRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
  ) {
    return this.governance.submitRuleForReview(actor, ruleId);
  }

  @Post('rules/:ruleId/claim-review')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.clinical.review')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.SUPER_ADMIN)
  claimRuleReview(
    @AuthUser() actor: AuthenticatedUser,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
  ) {
    return this.governance.claimRuleReview(actor, ruleId);
  }

  @Post('rules/:ruleId/review-decision')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.clinical.approve')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.SUPER_ADMIN)
  decideRuleReview(
    @AuthUser() actor: AuthenticatedUser,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() dto: SafetyGovernanceReviewDecisionDto,
  ) {
    return this.governance.decideRuleReview(actor, ruleId, dto);
  }

  @Post('rules/:ruleId/publish')
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.publish')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  publishRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
  ) {
    return this.governance.publishRule(actor, ruleId);
  }

  @Post('rules/:ruleId/suspend')
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.publish')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  suspendRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() dto: SafetyGovernanceReasonDto,
  ) {
    return this.governance.suspendRule(actor, ruleId, dto.reason);
  }

  // ── Phase 3 Final Gap Closure: validate/preview/deprecate/archive ────
  @Post('rules/validate')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  validateRule(@Body() dto: ValidateSafetyRuleDto) {
    return this.governance.validateRuleAst(dto.condition_ast);
  }

  @Post('protocols/validate')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  validateProtocol(@Body() dto: ValidateSafetyProtocolDto) {
    return this.governance.validateProtocolBlueprint(
      dto.scenario_category,
      dto.governance_blueprint,
      dto.related_question_keys,
    );
  }

  @Post('protocols/:protocolId/deprecate')
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.publish')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  deprecateProtocol(
    @AuthUser() actor: AuthenticatedUser,
    @Param('protocolId', new ParseUUIDPipe()) protocolId: string,
    @Body() dto: SafetyGovernanceReasonDto,
  ) {
    return this.governance.deprecateProtocol(actor, protocolId, dto.reason);
  }

  @Post('protocols/:protocolId/archive')
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.publish')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  archiveProtocol(
    @AuthUser() actor: AuthenticatedUser,
    @Param('protocolId', new ParseUUIDPipe()) protocolId: string,
    @Body() dto: SafetyGovernanceReasonDto,
  ) {
    return this.governance.archiveProtocol(actor, protocolId, dto.reason);
  }

  @Post('rules/:ruleId/deprecate')
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.publish')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  deprecateRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() dto: SafetyGovernanceReasonDto,
  ) {
    return this.governance.deprecateRule(actor, ruleId, dto.reason);
  }

  @Post('rules/:ruleId/archive')
  @UseGuards(PermissionGuard)
  @Permissions('safety.governance.publish')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  archiveRule(
    @AuthUser() actor: AuthenticatedUser,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() dto: SafetyGovernanceReasonDto,
  ) {
    return this.governance.archiveRule(actor, ruleId, dto.reason);
  }

  @Get('escalations/overdue')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.operations.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  listOverdueEscalations(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listOverdueEscalations(actor);
  }

  @Get('governance/review-due')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.governance.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  listReviewDue(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listReviewDueGovernance(actor);
  }

  // ── Urgent Clinical Review Queue & Safety Incidents ──────────────────
  @Get('escalations')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.operations.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPPORT,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  listEscalations(
    @AuthUser() actor: AuthenticatedUser,
    @Query('status') status?: string,
  ) {
    return this.governance.listEscalations(actor, status);
  }

  @Post('escalations/:escalationId/claim')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.operations.manage')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  claimEscalation(
    @AuthUser() actor: AuthenticatedUser,
    @Param('escalationId', new ParseUUIDPipe()) escalationId: string,
  ) {
    return this.governance.claimEscalation(actor, escalationId);
  }

  @Post('escalations/:escalationId/resolve')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.operations.manage')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  resolveEscalation(
    @AuthUser() actor: AuthenticatedUser,
    @Param('escalationId', new ParseUUIDPipe()) escalationId: string,
    @Body() dto: ResolveSafetyEscalationDto,
  ) {
    return this.governance.resolveEscalation(actor, escalationId, dto);
  }

  @Get('incidents')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.operations.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPPORT,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  listIncidents(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listIncidents(actor);
  }

  @Post('incidents')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.operations.manage')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  createIncident(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateSafetyIncidentDto,
  ) {
    return this.governance.createIncident(actor, dto);
  }

  @Patch('incidents/:incidentId')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.operations.manage')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  updateIncident(
    @AuthUser() actor: AuthenticatedUser,
    @Param('incidentId', new ParseUUIDPipe()) incidentId: string,
    @Body() dto: UpdateSafetyIncidentDto,
  ) {
    return this.governance.updateIncident(actor, incidentId, dto);
  }

  @Post('incidents/report')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  @ApiOperation({
    summary:
      'System-Level Safety: patient or provider reports safety complaint or high-risk breach',
  })
  reportSafetyComplaint(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ReportSafetyComplaintDto,
  ) {
    return this.governance.reportSafetyComplaint(actor, dto);
  }

  @Post('sessions/:serviceCaseId/deterioration')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  @ApiOperation({
    summary:
      'In-Session Safety: report patient clinical deterioration during active ServiceCase and escalate immediately',
  })
  reportInSessionDeterioration(
    @AuthUser() actor: AuthenticatedUser,
    @Param('serviceCaseId', new ParseUUIDPipe()) serviceCaseId: string,
    @Body() dto: ReportInSessionDeteriorationDto,
  ) {
    return this.governance.reportInSessionDeterioration(
      actor,
      serviceCaseId,
      dto,
    );
  }

  @Post('sessions/:serviceCaseId/followups')
  @Roles(
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  @ApiOperation({
    summary:
      'Post-Consultation Safety: create safety warning & clinical follow-up plan for a ServiceCase',
  })
  createFollowup(
    @AuthUser() actor: AuthenticatedUser,
    @Param('serviceCaseId', new ParseUUIDPipe()) serviceCaseId: string,
    @Body() dto: CreateSafetyFollowupDto,
  ) {
    return this.governance.createFollowup(actor, serviceCaseId, dto);
  }

  @Get('sessions/:serviceCaseId/followups')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  @ApiOperation({
    summary:
      'Post-Consultation Safety: list follow-up & red-flag guidance entries for a ServiceCase',
  })
  listSessionFollowups(
    @AuthUser() actor: AuthenticatedUser,
    @Param('serviceCaseId', new ParseUUIDPipe()) serviceCaseId: string,
  ) {
    return this.governance.listFollowupsForSession(actor, serviceCaseId);
  }

  @Get('followups')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.operations.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  @ApiOperation({
    summary:
      'Post-Consultation Safety: operational list of safety follow-ups and post-session alerts',
  })
  listOperationalFollowups(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listOperationalFollowups(actor);
  }

  @Post('followups/:followupId/respond')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER)
  @ApiOperation({
    summary:
      'Post-Consultation Safety: acknowledge follow-up guidance or escalate post-consultation deterioration',
  })
  respondToFollowup(
    @AuthUser() actor: AuthenticatedUser,
    @Param('followupId', new ParseUUIDPipe()) followupId: string,
    @Body() dto: RespondSafetyFollowupDto,
  ) {
    return this.governance.respondToFollowup(actor, followupId, dto);
  }

  @Get('governance-events')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('safety.governance.read')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  listGovernanceEvents(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listGovernanceEvents(actor);
  }
}
