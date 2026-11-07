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
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { COMMERCE_ADMIN_PERMISSION, COMMERCE_POLICY_KEYS } from '../constants';
import {
  ActivatePlanDto,
  IncidentDto,
  PlanDto,
  PolicyChangeDto,
  ReconfirmDto,
  RefundDto,
  ResolveIncidentDto,
  SettlementConfirmDto,
  SyncPricingDto,
  TrialAllocationDto,
} from '../dto/commerce.dto';
import { CommercePolicy } from '../entities/commerce.entity';
import { CommercePolicyService } from '../services/policy.service';
import { CommercePricingBridgeService } from '../services/pricing-bridge.service';
import { EmergencyNoticeService } from '../services/emergency-notice.service';
import { FreeTrialService } from '../services/trial.service';
import { OperationsService } from '../services/operations.service';
import { RefundService } from '../services/refund.service';
import { SettlementService } from '../services/settlement.service';
import { SubscriptionService } from '../services/subscription.service';

@ApiTags('consultation-commerce-admin')
@ApiBearerAuth('bearer')
@Controller('consultation-commerce/admin')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Permissions(COMMERCE_ADMIN_PERMISSION)
export class ConsultationAdminController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly policies: CommercePolicyService,
    private readonly trials: FreeTrialService,
    private readonly subscriptions: SubscriptionService,
    private readonly refunds: RefundService,
    private readonly settlement: SettlementService,
    private readonly operations: OperationsService,
    private readonly emergency: EmergencyNoticeService,
    private readonly pricingBridge: CommercePricingBridgeService,
  ) {}

  @Get('policies')
  async listPolicies() {
    return this.dataSource.transaction((manager) =>
      manager.getRepository(CommercePolicy).find(),
    );
  }

  @Post('policies')
  async changePolicy(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: PolicyChangeDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const result = await this.policies.change(manager, {
        key: dto.key,
        patch: dto.patch,
        actorUserId: actor.user_id,
        reason: dto.reason,
      });
      await this.operations.recordAdminAction(manager, {
        actorUserId: actor.user_id,
        action: 'commerce_policy_changed',
        reason: dto.reason,
        targetType: 'commerce_policy',
        targetId: result.policy_id,
      });
      return result;
    });
  }

  @Post('policies/reconfirm')
  async reconfirm(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ReconfirmDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const result = await this.policies.reconfirm(
        manager,
        dto.key,
        dto.version,
        actor.user_id,
        dto.reason,
      );
      await this.operations.recordAdminAction(manager, {
        actorUserId: actor.user_id,
        action: 'commerce_policy_reconfirmed',
        reason: dto.reason,
        targetType: 'commerce_policy',
        targetId: result.policy_id,
      });
      return result;
    });
  }

  @Get('policy-history')
  async policyHistory(@Query('key') key: string) {
    return this.dataSource.transaction((manager) =>
      this.policies.historyFor(
        manager,
        key as (typeof COMMERCE_POLICY_KEYS)[number],
      ),
    );
  }

  @Get('plans')
  async plans() {
    return this.dataSource.transaction((manager) =>
      this.subscriptions.listPlans(manager),
    );
  }

  @Post('plans')
  async createPlan(@AuthUser() actor: AuthenticatedUser, @Body() dto: PlanDto) {
    return this.dataSource.transaction(async (manager) => {
      const result = await this.subscriptions.createPlan(manager, {
        key: dto.key,
        quotaPerPeriod: dto.quotaPerPeriod,
        priceMinor: dto.priceMinor ?? null,
        durationDays: dto.durationDays ?? null,
        actorUserId: actor.user_id,
        reason: dto.reason,
      });
      await this.operations.recordAdminAction(manager, {
        actorUserId: actor.user_id,
        action: 'pro_plan_created',
        reason: dto.reason,
        targetType: 'pro_plan',
        targetId: result.plan_id,
      });
      return result;
    });
  }

  @Post('plans/activate')
  async activatePlan(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ActivatePlanDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const result = await this.subscriptions.activatePlan(
        manager,
        dto.key,
        actor.user_id,
        dto.reason,
      );
      await this.operations.recordAdminAction(manager, {
        actorUserId: actor.user_id,
        action: 'pro_plan_activated',
        reason: dto.reason,
        targetType: 'pro_plan',
        targetId: result.plan_id,
      });
      return result;
    });
  }

  @Post('trial-allocations')
  async allocate(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: TrialAllocationDto,
  ) {
    return this.dataSource.transaction((manager) =>
      this.trials.manualAllocate(manager, {
        userId: dto.userId,
        count: dto.count,
        actorUserId: actor.user_id,
        reason: dto.reason,
        idempotencyKey: dto.idempotencyKey,
      }),
    );
  }

  @Post('refunds')
  async refund(@AuthUser() actor: AuthenticatedUser, @Body() dto: RefundDto) {
    return this.dataSource.transaction((manager) =>
      this.refunds.refund(manager, {
        orderId: dto.orderId ?? null,
        caseId: dto.caseId,
        userId: actor.user_id,
        reason: dto.reason,
        actorUserId: actor.user_id,
        automatic: dto.automatic ?? false,
        idempotencyKey: dto.idempotencyKey,
      }),
    );
  }

  @Get('settlement-runs')
  async settlementRuns(@Query('providerUserId') providerUserId: string) {
    return this.dataSource.transaction((manager) =>
      this.settlement.providerReport(manager, providerUserId),
    );
  }

  @Post('settlement-runs/:id/confirm')
  async confirmSettlement(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SettlementConfirmDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const run = await manager
        .getRepository('SettlementRun')
        .findOne({ where: { run_id: id } });
      if (!run) return { error_code: 'SETTLEMENT_RUN_NOT_FOUND' };
      if (run.status === 'pending_review') {
        await this.settlement.approveRun(
          manager,
          id,
          actor.user_id,
          dto.reason,
        );
      }
      return this.settlement.confirmPayment(manager, {
        runId: id,
        actorUserId: actor.user_id,
        paymentReference: dto.paymentReference,
        reason: dto.reason,
      });
    });
  }

  @Get('incidents')
  async incidents(
    @Query('domain') domain?: string,
    @Query('status') status?: string,
  ) {
    return this.dataSource.transaction((manager) =>
      this.operations.search(manager, { domain, status }),
    );
  }

  @Post('incidents')
  async createIncident(@Body() dto: IncidentDto) {
    return this.dataSource.transaction((manager) =>
      this.operations.recordIncident(manager, dto),
    );
  }

  @Patch('incidents/:id')
  async resolveIncident(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ResolveIncidentDto,
  ) {
    return this.dataSource.transaction((manager) =>
      this.operations.resolveIncident(manager, {
        incidentId: id,
        actorUserId: actor.user_id,
        rootCause: dto.rootCause,
        fixVerification: dto.fixVerification,
      }),
    );
  }

  @Get('ops-summary')
  async opsSummary() {
    return this.dataSource.transaction((manager) =>
      this.operations.summary(manager),
    );
  }

  @Get('admin-action-logs')
  async adminActionLogs() {
    return this.dataSource.transaction((manager) =>
      manager.getRepository('AdminActionLog').find(),
    );
  }

  @Post('pricing/sync')
  async syncPricing(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: SyncPricingDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const result = await this.pricingBridge.sync(manager, actor.user_id);
      await this.operations.recordAdminAction(manager, {
        actorUserId: actor.user_id,
        action: 'pricing_catalog_synced',
        reason: dto.reason,
        targetType: 'pricing_config',
        targetId: result.pricing.pricing_config_id,
      });
      return result;
    });
  }

  @Get('emergency-notice')
  async emergencyNotice() {
    return this.dataSource.transaction((manager) =>
      this.emergency.notice(manager),
    );
  }
}
