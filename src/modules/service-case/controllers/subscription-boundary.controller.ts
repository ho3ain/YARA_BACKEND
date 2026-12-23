import {
  Body,
  Controller,
  Get,
  Headers,
  Optional,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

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
import { SubscribeDto } from '../../consultation-commerce/dto/commerce.dto';
import { SubscriptionGatewayService } from '../../consultation-commerce/services/subscription-gateway.service';
import {
  ALL_ACTORS,
  OutOfScopeBaseController,
} from './out-of-scope-base.controller';

/**
 * C-01 option A: the legacy `/subscriptions` surface is now a REAL endpoint,
 * delegating to the single converged SubscriptionGatewayService. It no longer
 * returns 501. Health Record and D-14 future capabilities remain default-deny.
 */
@ApiTags('consultation-commerce')
@ApiBearerAuth('bearer')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(...ALL_ACTORS)
@Controller('subscriptions')
export class SubscriptionBoundaryController extends OutOfScopeBaseController {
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

  @Get('plans')
  async plans(
    @AuthUser() actor: AuthenticatedUser,
    @Headers('x-request-id') correlationId?: string,
  ) {
    void actor;
    void correlationId;
    return this.requireGateway().plans();
  }

  @Post()
  async subscribe(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: SubscribeDto,
    @Headers('x-request-id') correlationId?: string,
  ) {
    void correlationId;
    return this.requireGateway().subscribe(actor, {
      planKey: dto.planKey,
      orderId: dto.orderId,
    });
  }

  @Post('wallet')
  async subscribeWithWallet(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: { planKey: string; idempotencyKey?: string },
    @Headers('idempotency-key') idemHeader?: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    void correlationId;
    const key = idemHeader ?? dto.idempotencyKey ?? `sub_wal_${Date.now()}`;
    return this.requireGateway().subscribeWithWallet(actor, {
      planKey: dto.planKey,
      idempotencyKey: key,
    });
  }
}
