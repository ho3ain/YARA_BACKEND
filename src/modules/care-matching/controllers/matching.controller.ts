import {
  Body,
  Controller,
  Delete,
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
  CancelAssignmentDto,
  CancelCareRequestDto,
  CreateAvailabilitySlotsDto,
  CreateCareRequestDto,
  EvaluateCareRequestDto,
  PatientConfirmOfferDto,
  ProviderRespondOfferDto,
  ReplaceAvailabilityWindowsDto,
  SelectShortlistCandidateDto,
  StartCareSessionDto,
  UpdateCareRequestPreferencesDto,
  UpdateMatchingPolicyDto,
  UpsertOperationalProfileDto,
} from '../dto/matching.dto';
import { AvailabilityService } from '../services/availability.service';
import { DomainOutboxService } from '../services/domain-outbox.service';
import { MatchingEngineService } from '../services/matching-engine.service';

@ApiTags('matching')
@ApiBearerAuth('bearer')
@Controller('matching')
@UseGuards(JwtAccessGuard, RolesGuard)
export class MatchingController {
  constructor(
    private readonly matching: MatchingEngineService,
    private readonly availability: AvailabilityService,
    private readonly outbox: DomainOutboxService,
  ) {}

  // ── Patient CareRequest & Matching Flows ─────────────────────────────
  @Get('providers/:providerUserId/selection-eligibility')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  @ApiOperation({
    summary:
      'Check Specific Provider eligibility & available slots (never bypasses Safety Gate)',
  })
  getProviderEligibility(
    @Param('providerUserId', new ParseUUIDPipe()) providerUserId: string,
  ) {
    return this.matching.getProviderSelectionEligibility(providerUserId, false);
  }

  @Get('providers/by-profile/:profileId/eligibility')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  @ApiOperation({
    summary:
      'Check Specific Provider eligibility by PublicProfessional profile ID without leaking user_id',
  })
  getProviderEligibilityByProfile(
    @Param('profileId', new ParseUUIDPipe()) profileId: string,
  ) {
    return this.matching.getProviderSelectionEligibility(profileId, true);
  }

  @Post('care-requests')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER)
  @ApiOperation({
    summary:
      'Create CareRequest (5 modes) and optionally run 7-layer Safety + 4-stage Matching',
  })
  createCareRequest(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateCareRequestDto,
  ) {
    return this.matching.createCareRequest(actor, dto);
  }

  @Get('care-requests')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPPORT,
  )
  listCareRequests(@AuthUser() actor: AuthenticatedUser) {
    return this.matching.listCareRequests(actor);
  }

  @Get('care-requests/:careRequestId')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPPORT,
  )
  getCareRequest(
    @AuthUser() actor: AuthenticatedUser,
    @Param('careRequestId', new ParseUUIDPipe()) careRequestId: string,
  ) {
    return this.matching.getCareRequest(actor, careRequestId);
  }

  @Post('care-requests/:careRequestId/evaluate-and-match')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER)
  evaluateAndMatch(
    @AuthUser() actor: AuthenticatedUser,
    @Param('careRequestId', new ParseUUIDPipe()) careRequestId: string,
    @Body() dto: EvaluateCareRequestDto,
  ) {
    return this.matching.evaluateAndMatch(actor, careRequestId, dto);
  }

  @Post('care-requests/:careRequestId/shortlist/select')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER)
  selectShortlistCandidate(
    @AuthUser() actor: AuthenticatedUser,
    @Param('careRequestId', new ParseUUIDPipe()) careRequestId: string,
    @Body() dto: SelectShortlistCandidateDto,
  ) {
    return this.matching.selectShortlistCandidate(actor, careRequestId, dto);
  }

  @Post('offers/:offerId/patient-confirm')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER)
  patientConfirmOffer(
    @AuthUser() actor: AuthenticatedUser,
    @Param('offerId', new ParseUUIDPipe()) offerId: string,
    @Body() dto: PatientConfirmOfferDto,
  ) {
    return this.matching.patientConfirmOffer(actor, offerId, dto);
  }

  @Post('care-requests/:careRequestId/cancel')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER)
  cancelCareRequest(
    @AuthUser() actor: AuthenticatedUser,
    @Param('careRequestId', new ParseUUIDPipe()) careRequestId: string,
    @Body() dto: CancelCareRequestDto,
  ) {
    return this.matching.cancelCareRequest(actor, careRequestId, dto);
  }

  @Post('assignments/:assignmentId/start-session')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.DOCTOR,
    UserRole.PHARMACIST,
  )
  startCareSession(
    @AuthUser() actor: AuthenticatedUser,
    @Param('assignmentId', new ParseUUIDPipe()) assignmentId: string,
    @Body() dto?: StartCareSessionDto,
  ) {
    return this.matching.startCareSession(actor, assignmentId, dto);
  }

  // ── Phase 3 Final Gap Closure: preferences/history/cancel/availability ─
  @Patch('care-requests/:careRequestId/preferences')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER)
  updatePreferences(
    @AuthUser() actor: AuthenticatedUser,
    @Param('careRequestId', new ParseUUIDPipe()) careRequestId: string,
    @Body() dto: UpdateCareRequestPreferencesDto,
  ) {
    return this.matching.updateCareRequestPreferences(
      actor,
      careRequestId,
      dto,
    );
  }

  @Get('care-requests/:careRequestId/history')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPPORT,
  )
  getHistory(
    @AuthUser() actor: AuthenticatedUser,
    @Param('careRequestId', new ParseUUIDPipe()) careRequestId: string,
  ) {
    return this.matching.getCareRequestHistory(actor, careRequestId);
  }

  @Post('assignments/:assignmentId/cancel')
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  cancelAssignment(
    @AuthUser() actor: AuthenticatedUser,
    @Param('assignmentId', new ParseUUIDPipe()) assignmentId: string,
    @Body() dto: CancelAssignmentDto,
  ) {
    return this.matching.cancelAssignment(actor, assignmentId, dto);
  }

  @Get('providers/:providerUserId/availability')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Roles(
    UserRole.PATIENT,
    UserRole.CAREGIVER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  getProviderAvailability(
    @Param('providerUserId', new ParseUUIDPipe()) providerUserId: string,
  ) {
    return this.matching.getProviderAvailabilityForPatient(providerUserId);
  }

  @Get('ops/requests')
  @UseGuards(PermissionGuard)
  @Permissions('matching.operations.read')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPPORT)
  listActiveRequests(@AuthUser() actor: AuthenticatedUser) {
    return this.matching.listActiveRequests(actor);
  }

  // ── Provider Availability & Offer Handling (Doctor & Pharmacist) ─────
  @Get('provider/eligibility')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  getMyProviderEligibility(@AuthUser() actor: AuthenticatedUser) {
    return this.matching.getProviderSelectionEligibility(actor.user_id, false);
  }

  @Get('provider/operational-profile')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  getMyOperationalProfile(@AuthUser() actor: AuthenticatedUser) {
    return this.availability.getMyProfile(actor);
  }

  @Put('provider/operational-profile')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  upsertMyOperationalProfile(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpsertOperationalProfileDto,
  ) {
    return this.availability.upsertOperationalProfile(actor, dto);
  }

  @Put('provider/availability-windows')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  replaceWindows(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ReplaceAvailabilityWindowsDto,
  ) {
    return this.availability.replaceAvailabilityWindows(actor, dto);
  }

  @Post('provider/slots')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  createSlots(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateAvailabilitySlotsDto,
  ) {
    return this.availability.createSlots(actor, dto);
  }

  @Delete('provider/slots/:slotId')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  deleteSlot(
    @AuthUser() actor: AuthenticatedUser,
    @Param('slotId', new ParseUUIDPipe()) slotId: string,
  ) {
    return this.availability.deleteSlot(actor, slotId);
  }

  @Get('provider/offers')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  listProviderOffers(@AuthUser() actor: AuthenticatedUser) {
    return this.matching.listProviderOffers(actor);
  }

  @Post('provider/offers/:offerId/respond')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  providerRespondOffer(
    @AuthUser() actor: AuthenticatedUser,
    @Param('offerId', new ParseUUIDPipe()) offerId: string,
    @Body() dto: ProviderRespondOfferDto,
  ) {
    return this.matching.providerRespondOffer(actor, offerId, dto);
  }

  @Get('provider/assignments')
  @UseGuards(ProfessionalAuthorityGuard, PermissionGuard)
  @Permissions('provider.matching.work')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  listProviderAssignments(@AuthUser() actor: AuthenticatedUser) {
    return this.matching.listProviderAssignments(actor);
  }

  // ── Policy & Matching Operations (YARA_PANEL) ────────────────────────
  @Get('policies')
  @UseGuards(PermissionGuard)
  @Permissions('matching.operations.read')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPPORT)
  listPolicies(@AuthUser() actor: AuthenticatedUser) {
    return this.matching.listPolicies(actor);
  }

  @Post('policies')
  @UseGuards(PermissionGuard)
  @Permissions('matching.policy.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  updatePolicy(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateMatchingPolicyDto,
  ) {
    return this.matching.updatePolicy(actor, dto);
  }

  @Get('ops/requests/:careRequestId/trace')
  @UseGuards(PermissionGuard)
  @Permissions('matching.operations.read')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPPORT)
  getOpsTrace(
    @AuthUser() actor: AuthenticatedUser,
    @Param('careRequestId', new ParseUUIDPipe()) careRequestId: string,
  ) {
    return this.matching.getOpsRequestTrace(actor, careRequestId);
  }

  @Post('ops/offers/sweep-expired')
  @UseGuards(PermissionGuard)
  @Permissions('matching.operations.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  sweepExpired() {
    return this.matching.sweepExpiredOffers();
  }

  @Get('ops/outbox')
  @UseGuards(PermissionGuard)
  @Permissions('matching.operations.read')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPPORT)
  listOutbox(
    @AuthUser() actor: AuthenticatedUser,
    @Query('limit') limit?: string,
  ) {
    return this.outbox.listEvents(
      actor,
      limit ? Math.max(1, Math.min(200, Number(limit))) : 50,
    );
  }

  @Post('ops/outbox/dispatch')
  @UseGuards(PermissionGuard)
  @Permissions('matching.operations.manage')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  dispatchOutbox() {
    return this.outbox.dispatchPending();
  }
}
