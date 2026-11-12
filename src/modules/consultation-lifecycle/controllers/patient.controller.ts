import { CaseConsentGuard } from '../../service-case/guards/case-consent.guard';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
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
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CreateAppealDto,
  CreatePendingOrderDto,
  CreateReportDto,
  CreateSurveyDto,
  CreateWalletHoldDto,
  RespondEndDto,
} from '../dto/lifecycle.dto';
import { ConsultationLifecycleService } from '../services/lifecycle.service';

@ApiTags('consultation-lifecycle')
@ApiBearerAuth('bearer')
@Controller('consultation-lifecycle/patient')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  CaseConsentGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(UserRole.PATIENT)
export class ConsultationLifecyclePatientController {
  constructor(private readonly lifecycle: ConsultationLifecycleService) {}

  @Get('policy')
  async policy() {
    return this.lifecycle.publicPolicy();
  }

  /** The ONLY active checkout path: no entitlement is consumed before accept. */
  @Post('checkout-intents')
  async createPendingOrder(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreatePendingOrderDto,
  ) {
    return this.lifecycle.createPendingOrder(actor, dto);
  }

  /** Patient cancels while the case is still awaiting provider acceptance. */
  @Post('cases/:caseId/cancel')
  async cancelBeforeAcceptance(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
  ) {
    return this.lifecycle.cancelBeforeAcceptance(actor, caseId);
  }

  /** Server-owned current Pro subscription; never a client-invented plan. */
  @Get('subscriptions/me')
  async currentSubscription(@AuthUser() actor: AuthenticatedUser) {
    return this.lifecycle.getCurrentSubscription(actor);
  }

  /**
   * K03 architecture: records a policy-pending hold INTENT only. No real
   * reserve is created until the owner approves the hold policy.
   */
  @Post('wallet-holds')
  async createWalletHold(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateWalletHoldDto,
  ) {
    return this.lifecycle.createWalletHold(actor, dto);
  }

  @Get('cases/:caseId/access')
  async access(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
  ) {
    return this.lifecycle.getAccess(actor, caseId);
  }

  @Get('cases/:caseId/end-request')
  async endRequest(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
  ) {
    return this.lifecycle.getPendingEndRequest(actor, caseId);
  }

  @Patch('end-requests/:endRequestId')
  async respondEndRequest(
    @AuthUser() actor: AuthenticatedUser,
    @Param('endRequestId', new ParseUUIDPipe()) endRequestId: string,
    @Body() dto: RespondEndDto,
  ) {
    return this.lifecycle.respondEndRequest(actor, endRequestId, dto);
  }

  @Post('cases/:caseId/appeals')
  async createAppeal(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
    @Body() dto: CreateAppealDto,
  ) {
    return this.lifecycle.createAppeal(actor, { ...dto, caseId });
  }

  @Post('cases/:caseId/surveys')
  async createSurvey(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
    @Body() dto: CreateSurveyDto,
  ) {
    return this.lifecycle.createSurvey(actor, { ...dto, caseId });
  }

  @Post('cases/:caseId/reports')
  async createReport(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
    @Body() dto: CreateReportDto,
  ) {
    return this.lifecycle.createReport(actor, { ...dto, caseId });
  }
}
