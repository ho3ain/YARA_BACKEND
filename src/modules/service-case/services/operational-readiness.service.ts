import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { PaymentGatewayReadinessService } from './payment-gateway-readiness.service';
import { NotificationTemplateResolverService } from './notification-template-resolver.service';
import { OperationalMetricsService } from './operational-metrics.service';

export interface HealthAxis {
  status: 'ok' | 'degraded' | 'blocked' | 'not_authorized';
  reasons: string[];
}

/**
 * Readiness is explicitly split: liveness != technical health != dependency
 * health != operational readiness != release readiness. No monitoring stack,
 * on-call owner, thresholds or production authorization are assumed (D-12/D-13).
 */
@Injectable()
export class OperationalReadinessService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly gateway: PaymentGatewayReadinessService,
    private readonly templates: NotificationTemplateResolverService,
    private readonly metrics: OperationalMetricsService,
  ) {}

  liveness(): { status: 'alive'; checked_at: string } {
    return { status: 'alive', checked_at: new Date().toISOString() };
  }

  async technicalHealth(): Promise<HealthAxis> {
    const reasons: string[] = [];
    if (!this.dataSource.isInitialized)
      reasons.push('DATABASE_NOT_INITIALIZED');
    try {
      await this.dataSource.query('SELECT 1');
    } catch {
      reasons.push('DATABASE_UNREACHABLE');
    }
    if (!process.env.MEDICAL_DATA_KEY)
      reasons.push('ENCRYPTION_KEY_NOT_CONFIGURED');
    return {
      status: reasons.length ? 'degraded' : 'ok',
      reasons,
    };
  }

  async dependencyHealth(): Promise<Record<string, HealthAxis>> {
    const gateway = this.gateway.inspect();
    const template = this.templates.resolve('case.created');
    return {
      database: await this.technicalHealth(),
      payment_gateway: {
        status: gateway.configured ? 'ok' : 'blocked',
        reasons: gateway.configured ? [] : [gateway.reason],
      },
      malware_scanner: {
        status: 'blocked',
        reasons: ['MALWARE_SCANNER_NOT_CONFIGURED'],
      },
      notification_templates: {
        status: template.configured ? 'ok' : 'blocked',
        reasons: template.configured ? [] : [template.reason],
      },
      monitoring_stack: {
        status: 'not_authorized',
        reasons: ['MONITORING_STACK_AWAITING_APPROVAL'],
      },
    };
  }

  operationalReadiness(): HealthAxis {
    return {
      status: 'blocked',
      reasons: [
        'PAYMENT_GATEWAY_AWAITING_DECISION',
        'PRICING_AWAITING_DECISION',
        'SLA_VALUES_AWAITING_DECISION',
        'REFUND_POLICY_AWAITING_DECISION',
        'SETTLEMENT_MODEL_AWAITING_DECISION',
        'SCANNER_VENDOR_AWAITING_DECISION',
        'SAFETY_REFERRAL_TEXT_AWAITING_DECISION',
        'CONSENT_LEGAL_CONFIG_AWAITING_DECISION',
        'NOTIFICATION_TEMPLATES_AWAITING_DECISION',
        'OBSERVABILITY_STACK_AWAITING_DECISION',
        'STAGING_PRODUCTION_AUTHORIZATION_AWAITING_DECISION',
      ],
    };
  }

  releaseReadiness(): Record<string, HealthAxis> {
    return {
      backend_core: { status: 'ok', reasons: ['VERIFIED_LOCALLY'] },
      local_runtime: {
        status: 'ok',
        reasons: ['POSTGRES_RUNTIME_VERIFIED_LOCALLY'],
      },
      security_review: {
        status: 'blocked',
        reasons: ['INDEPENDENT_SECURITY_REVIEW_NOT_PERFORMED'],
      },
      frontend_development: {
        status: 'ok',
        reasons: ['API_CONTRACT_AND_OPENAPI_AVAILABLE'],
      },
      full_integration: {
        status: 'blocked',
        reasons: ['REAL_GATEWAY_SCANNER_TEMPLATES_NOT_CONFIGURED'],
      },
      staging: {
        status: 'not_authorized',
        reasons: ['STAGING_AUTHORIZATION_AWAITING_DECISION'],
      },
      production: {
        status: 'not_authorized',
        reasons: ['PRODUCTION_AUTHORIZATION_AWAITING_DECISION'],
      },
    };
  }

  async metricsSnapshot(): Promise<{
    counts: Record<string, number>;
    updated_at: string;
  }> {
    void this.config;
    return this.metrics.snapshot();
  }
}
