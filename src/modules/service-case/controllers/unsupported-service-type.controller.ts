import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Controller,
  Headers,
  Optional,
  Post,
  ServiceUnavailableException,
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
import { UNSUPPORTED_SERVICE_TYPE_CAPABILITY } from '../services/capability-guard.service';
import {
  ALL_ACTORS,
  OutOfScopeBaseController,
} from './out-of-scope-base.controller';
import { SubscriptionGatewayService } from '../../consultation-commerce/services/subscription-gateway.service';

@ApiTags('pharmacist-services-out-of-scope')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 501, description: 'CAPABILITY_OUT_OF_SCOPE' })
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(...ALL_ACTORS)
@Controller('service-catalog')
export class UnsupportedServiceTypeController extends OutOfScopeBaseController {
  constructor(
    capabilities: CapabilityGuardService,
    healthRecords: HealthRecordBoundaryService,
    @Optional() private readonly gateway?: SubscriptionGatewayService,
  ) {
    super(capabilities, healthRecords);
  }

  private async denyType(
    serviceTypeKey: string,
    actor: AuthenticatedUser,
    correlationId?: string,
  ): Promise<never> {
    const capability =
      UNSUPPORTED_SERVICE_TYPE_CAPABILITY[serviceTypeKey] ??
      'unregistered_service_type';
    return this.deny(
      capability,
      actor,
      this.context(null, correlationId, 'service_catalog'),
    );
  }

  @Post('service-types/medication-review')
  async medicationReview(
    @AuthUser() actor: AuthenticatedUser,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.denyType('medication_review', actor, correlationId);
  }

  @Post('service-types/realtime-consultation')
  async realtime(
    @AuthUser() actor: AuthenticatedUser,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.denyType('realtime_consultation', actor, correlationId);
  }

  @Post('service-types/voice-consultation')
  async voice(
    @AuthUser() actor: AuthenticatedUser,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.denyType('voice_consultation', actor, correlationId);
  }

  @Post('service-types/video-consultation')
  async video(
    @AuthUser() actor: AuthenticatedUser,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.denyType('video_consultation', actor, correlationId);
  }

  @Post('service-types/subscription')
  async subscription(
    @AuthUser() actor: AuthenticatedUser,
    @Headers('x-request-id') correlationId?: string,
  ) {
    void actor;
    void correlationId;
    if (!this.gateway) {
      throw new ServiceUnavailableException(
        'SUBSCRIPTION_GATEWAY_NOT_CONFIGURED',
      );
    }
    return this.gateway.serviceTypeDescriptor();
  }
}
