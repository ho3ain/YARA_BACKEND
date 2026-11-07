import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { EntityManager } from 'typeorm';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { RlsContextService } from '../../security/services/rls-context.service';
import { PaginationDto } from '../dto/pagination.dto';
import { CaseConsent } from '../entities/service-case.entity';
import { CaseOutboxEvent } from '../entities/financial.entity';
import { AttachmentScanJob } from '../entities/hardening.entity';
import {
  METRIC_KEYS,
  OperationalMetricsService,
} from '../services/operational-metrics.service';
import { OperationalReadinessService } from '../services/operational-readiness.service';
import { PaymentGatewayReadinessService } from '../services/payment-gateway-readiness.service';
import { NotificationTemplateResolverService } from '../services/notification-template-resolver.service';
import { CapabilityDenial } from '../entities/hardening.entity';
import { PolicyRegistryService } from '../services/policy-registry.service';
import {
  PAYMENT_GATEWAY,
  type PaymentGatewayAdapter,
} from '../services/payment-gateway.adapter';
import {
  MALWARE_SCANNER,
  type MalwareScannerAdapter,
} from '../services/malware-scanner.adapter';

/** Operational visibility. No PHI, raw payloads or internal keys are returned. */
@ApiTags('pharmacist-services-admin')
@ApiBearerAuth('bearer')
@Controller('pharmacist-services/admin')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Permissions('service_case.admin.manage')
export class PharmacistOpsController {
  constructor(
    private readonly rls: RlsContextService,
    private readonly policies: PolicyRegistryService,
    private readonly metrics: OperationalMetricsService,
    private readonly readinessService: OperationalReadinessService,
    private readonly gatewayReadiness: PaymentGatewayReadinessService,
    private readonly templates: NotificationTemplateResolverService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayAdapter,
    @Inject(MALWARE_SCANNER) private readonly scanner: MalwareScannerAdapter,
  ) {}

  @Get('health')
  liveness() {
    return this.readinessService.liveness();
  }

  @Get('technical-health')
  async technicalHealth() {
    return this.readinessService.technicalHealth();
  }

  @Get('dependency-health')
  async dependencyHealth() {
    return this.readinessService.dependencyHealth();
  }

  @Get('operational-readiness')
  operationalReadiness() {
    return this.readinessService.operationalReadiness();
  }

  @Get('release-readiness')
  releaseReadiness() {
    return this.readinessService.releaseReadiness();
  }

  @Get('gateway-diagnostics')
  gatewayDiagnostics() {
    return {
      gateway: this.gatewayReadiness.inspect(),
      callback_contract: this.gatewayReadiness.callbackContractKeys(),
      template: this.templates.resolve('case.created'),
    };
  }

  @Get('capability-denials')
  async capabilityDenials(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PaginationDto,
  ) {
    return this.rls.withAdmin(actor, async (manager: EntityManager) => {
      const rows = await manager.getRepository(CapabilityDenial).find({
        order: { created_at: 'DESC' },
      });
      return {
        items: rows
          .slice((query.page - 1) * query.limit, query.page * query.limit)
          .map((row) => ({
            denial_id: row.denial_id,
            capability: row.capability,
            actor_id: row.actor_user_id,
            surface: row.source,
            reason_code: row.reason_code,
            created_at: row.created_at?.toISOString() ?? null,
          })),
        total: rows.length,
      };
    });
  }

  @Get('readiness')
  async readiness(@AuthUser() actor: AuthenticatedUser) {
    const policies = await this.rls.withAdmin(actor, (manager: EntityManager) =>
      this.policies.readiness(manager),
    );
    const gatewayOperational = this.gateway.name !== 'unconfigured';
    const scannerOperational = this.scanner.name !== 'unconfigured';
    const ready =
      policies.effective && gatewayOperational && scannerOperational;
    return {
      ready,
      status: ready ? 'ready' : 'blocked',
      policies,
      gateway: { configured: gatewayOperational, adapter: this.gateway.name },
      scanner: { configured: scannerOperational, adapter: this.scanner.name },
      checked_at: new Date().toISOString(),
    };
  }

  @Get('metrics')
  async metricsSnapshot() {
    return this.metrics.snapshot();
  }

  @Get('job-failures')
  async jobFailures(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PaginationDto,
  ) {
    return this.rls.withAdmin(actor, async (manager: EntityManager) => {
      const outbox = (await manager.getRepository(CaseOutboxEvent).find())
        .filter((row) => row.status === 'failed' || row.status === 'dead')
        .map((row) => ({
          kind: 'outbox',
          id: row.outbox_id,
          case_id: row.case_id,
          event_type: row.event_type,
          status: row.status,
          error_code: row.last_error_code,
          dead_lettered_at: row.dead_lettered_at?.toISOString() ?? null,
        }));
      const scans = (await manager.getRepository(AttachmentScanJob).find())
        .filter((row) => row.status === 'failed' || row.status === 'dead')
        .map((row) => ({
          kind: 'attachment_scan',
          id: row.scan_job_id,
          case_id: row.case_id,
          status: row.status,
          error_code: row.last_error_code,
        }));
      const all = [...outbox, ...scans];
      return {
        items: all.slice(
          (query.page - 1) * query.limit,
          query.page * query.limit,
        ),
        total: all.length,
      };
    });
  }

  @Get('consents')
  async consents(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PaginationDto,
  ) {
    return this.rls.withAdmin(actor, async (manager: EntityManager) => {
      const rows = await manager.getRepository(CaseConsent).find();
      return {
        items: rows
          .slice((query.page - 1) * query.limit, query.page * query.limit)
          .map((row) => ({
            consent_id: row.consent_id,
            case_id: row.case_id,
            purpose: row.purpose,
            status: row.status,
            policy_version: row.policy_version,
            granted_at: row.granted_at?.toISOString() ?? null,
            expires_at: row.expires_at?.toISOString() ?? null,
            revoked_at: row.revoked_at?.toISOString() ?? null,
          })),
        total: rows.length,
      };
    });
  }

  @Get('metric-keys')
  metricKeys() {
    return { keys: [...METRIC_KEYS] };
  }
}
