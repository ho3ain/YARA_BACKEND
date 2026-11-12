import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { CaseConsentGuard } from '../guards/case-consent.guard';
import {
  Body,
  Controller,
  Optional,
  ServiceUnavailableException,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CapabilityGuardService,
  HealthRecordBoundaryService,
} from '../services/capability-guard.service';
import {
  ALL_ACTORS,
  OutOfScopeBaseController,
} from './out-of-scope-base.controller';
import { SubscriptionGatewayService } from '../../consultation-commerce/services/subscription-gateway.service';

/** D-14 default-deny surface for future capabilities. No feature flag exists. */
@ApiTags('pharmacist-services-out-of-scope')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 501, description: 'CAPABILITY_OUT_OF_SCOPE' })
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  CaseConsentGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(...ALL_ACTORS)
@Controller('service-cases')
export class UnsupportedCapabilityController extends OutOfScopeBaseController {
  constructor(
    capabilities: CapabilityGuardService,
    healthRecords: HealthRecordBoundaryService,
    @Optional() private readonly gateway?: SubscriptionGatewayService,
  ) {
    super(capabilities, healthRecords);
  }

  private requireGateway(): SubscriptionGatewayService {
    if (!this.gateway) {
      throw new ServiceUnavailableException(
        'SUBSCRIPTION_GATEWAY_NOT_CONFIGURED',
      );
    }
    return this.gateway;
  }

  @Post(':id/medication-review')
  async medicationReview(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.deny(
      'medication_review',
      actor,
      this.context(id, correlationId),
    );
  }

  @Get(':id/realtime')
  async realtime(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.deny(
      'realtime_messaging',
      actor,
      this.context(id, correlationId),
    );
  }

  @Post(':id/voice-sessions')
  async voice(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.deny(
      'voice_consultation',
      actor,
      this.context(id, correlationId),
    );
  }

  @Post(':id/video-sessions')
  async video(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.deny(
      'video_consultation',
      actor,
      this.context(id, correlationId),
    );
  }

  @Get(':id/subscription')
  async subscriptionStatus(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    void correlationId;
    return this.requireGateway().caseStatus(actor, id);
  }

  @Post(':id/subscription')
  async subscriptionCreate(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body('idempotencyKey') idempotencyKey: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    void correlationId;
    if (!idempotencyKey || idempotencyKey.length < 8) {
      throw new ServiceUnavailableException('IDEMPOTENCY_KEY_REQUIRED');
    }
    return this.requireGateway().consumeCaseQuota(actor, id, idempotencyKey);
  }
}
