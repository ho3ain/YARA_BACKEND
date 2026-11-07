import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { createInMemoryHarness } from '../testing/in-memory-data-source';
import { PharmacistOpsController } from '../controllers/ops.controller';
import {
  METRIC_KEYS,
  OperationalMetricsService,
} from './operational-metrics.service';
import { OperationalReadinessService } from './operational-readiness.service';
import { PaymentGatewayReadinessService } from './payment-gateway-readiness.service';
import { NotificationTemplateResolverService } from './notification-template-resolver.service';
import { StructuredLogService } from './structured-log.service';
import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { PolicyRegistryService } from './policy-registry.service';
import { UnconfiguredPaymentGateway } from './payment-gateway.adapter';
import { UnconfiguredMalwareScanner } from './malware-scanner.adapter';
import { POLICY_KEYS } from './policy-registry.service';

const admin: AuthenticatedUser = {
  sub: 'admin-1',
  user_id: 'admin-1',
  role: UserRole.ADMIN,
  permissions: ['service_case.admin.manage', 'service_case.finance.manage'],
};

function policyConfig(key: string): Record<string, unknown> {
  switch (key) {
    case 'safety':
      return {
        policy_version: 'v1',
        notice_templates: {
          scope_notice_fa: 'x',
          emergency_notice_fa: 'x',
          consultation_notice_fa: 'x',
        },
        emergency_topic_keys: [],
        allowed_referral_domains: [],
      };
    case 'files':
      return {
        storage_dir: '/tmp',
        max_bytes: 1000,
        max_files_per_case: 2,
        allowed_mime_types: ['image/png'],
        signed_url_ttl_seconds: 60,
      };
    case 'assignment':
      return {
        timezone: 'Asia/Tehran',
        offer_ttl_minutes: 5,
        topic_match_weight: 1,
        intent_match_weight: 1,
        load_balance_weight: 1,
        availability_weight: 1,
        priority_weights: { standard: 1 },
      };
    case 'follow_up':
      return { max_followups: 1 };
    case 'consent':
      return {
        policy_version: 'v1',
        max_ttl_minutes: 10,
        approved_purposes: {},
        approved_scopes: [],
      };
    case 'notifications':
      return { template_version: 'v1', outbox_max_attempts: 2, templates: {} };
    case 'refund':
      return {
        policy_version: 'v1',
        allowed_reasons: [],
        partial_refund_enabled: false,
        automatic_refunds_enabled: false,
        refund_approval_permission: 'service_case.finance.manage',
      };
    case 'scanner':
      return {
        policy_version: 'v1',
        max_attempts: 2,
        lease_seconds: 30,
        fail_closed: true,
      };
    case 'payment_reconciliation':
      return {
        policy_version: 'v1',
        interval_minutes: 5,
        max_attempts: 2,
        stale_after_minutes: 10,
      };
    default:
      return {};
  }
}

function makeController(harness: ReturnType<typeof createInMemoryHarness>) {
  const rls = {
    withAdmin: (
      actor: unknown,
      work: (manager: unknown) => Promise<unknown>,
    ) => {
      void actor;
      return work(harness.manager);
    },
    withService: (
      service: string,
      work: (manager: unknown) => Promise<unknown>,
    ) => {
      void service;
      return work(harness.manager);
    },
  } as unknown as RlsContextService;
  const metrics = new OperationalMetricsService(rls);
  const config = { get: () => undefined } as unknown as ConfigService;
  const logs = { log: () => undefined } as unknown as StructuredLogService;
  const gateway = new UnconfiguredPaymentGateway();
  const gatewayReadiness = new PaymentGatewayReadinessService(
    gateway,
    config,
    logs,
  );
  const templates = new NotificationTemplateResolverService(metrics);
  const dataSource = {
    isInitialized: true,
    query: () => Promise.resolve([{ ok: 1 }]),
  } as unknown as DataSource;
  const readiness = new OperationalReadinessService(
    dataSource,
    config,
    gatewayReadiness,
    templates,
    metrics,
  );
  return {
    rls,
    metrics,
    controller: new PharmacistOpsController(
      rls,
      new PolicyRegistryService(),
      metrics,
      readiness,
      gatewayReadiness,
      templates,
      gateway,
      new UnconfiguredMalwareScanner(),
    ),
  };
}

describe('Operational readiness, metrics and runbook surfaces', () => {
  it('reports blocked readiness when gateway/scanner are unconfigured', async () => {
    const harness = createInMemoryHarness();
    for (const key of POLICY_KEYS) {
      harness.add('ServicePolicy', {
        domain: 'pharmacist_services',
        key,
        version: 1,
        active: true,
        config: policyConfig(key),
      });
    }
    const { controller } = makeController(harness);
    expect(controller.liveness().status).toBe('alive');
    const readiness = await controller.readiness(admin);
    expect(readiness.ready).toBe(false);
    expect(readiness.policies.effective).toBe(true);
    expect(readiness.gateway.configured).toBe(false);
    expect(readiness.scanner.configured).toBe(false);
    expect(controller.metricKeys().keys).toEqual([...METRIC_KEYS]);
  });

  it('exposes durable counters without PHI', async () => {
    const harness = createInMemoryHarness();
    const rls = {
      withService: (
        service: string,
        work: (manager: unknown) => Promise<unknown>,
      ) => {
        void service;
        return work(harness.manager);
      },
      withAdmin: (
        actor: unknown,
        work: (manager: unknown) => Promise<unknown>,
      ) => {
        void actor;
        return work(harness.manager);
      },
    } as unknown as RlsContextService;
    const metrics = new OperationalMetricsService(rls);
    await metrics.increment(harness.manager, 'case.created');
    await metrics.increment(harness.manager, 'case.created');
    const snapshot = await metrics.snapshot();
    expect(snapshot.counts['case.created']).toBe(2);
    expect(JSON.stringify(snapshot)).not.toContain('question');
  });

  it('lists job failures and consent metadata without internal secrets', async () => {
    const harness = createInMemoryHarness();
    harness.add('CaseOutboxEvent', {
      outbox_id: 'o1',
      case_id: 'c1',
      event_type: 'case.submitted',
      dedupe_key: 'd1',
      recipient_user_id: 'p1',
      payload: {},
      status: 'dead',
      attempts: 3,
      available_at: new Date(),
      dead_lettered_at: new Date(),
      last_error_code: 'POISON',
    });
    harness.add('AttachmentScanJob', {
      scan_job_id: 's1',
      case_id: 'c1',
      attachment_id: 'a1',
      status: 'dead',
      attempts: 3,
      max_attempts: 3,
      lease_expires_at: null,
      dedupe_key: 'sd1',
      last_error_code: 'SCAN_MAX_ATTEMPTS',
    });
    harness.add('CaseConsent', {
      consent_id: 'consent-1',
      case_id: 'c1',
      patient_user_id: 'p1',
      purpose: 'future_health_record_review',
      scopes: ['health_record_summary'],
      policy_version: 'v1',
      status: 'withdrawn',
      granted_at: new Date(),
      expires_at: new Date(Date.now() + 60000),
      revoked_at: new Date(),
      revoked_by: 'p1',
    });
    const { controller } = makeController(harness);
    const failures = await controller.jobFailures(admin, {
      page: 1,
      limit: 20,
    });
    expect(failures.total).toBe(2);
    const consents = await controller.consents(admin, { page: 1, limit: 20 });
    expect(consents.total).toBe(1);
    expect(JSON.stringify(consents)).not.toContain('health_record_summary');
  });
});
