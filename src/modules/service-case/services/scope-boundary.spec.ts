import {
  ForbiddenException,
  NotImplementedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

import { AuditService } from '../../audit/services/audit.service';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { createInMemoryHarness } from '../testing/in-memory-data-source';
import { CaseOutboxService } from './outbox.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { StructuredLogService } from './structured-log.service';
import {
  ALLOWED_EVENT_PREFIXES,
  CapabilityGuardService,
  HealthRecordBoundaryService,
  UNSUPPORTED_EVENT_PATTERNS,
  UNSUPPORTED_SERVICE_TYPE_CAPABILITY,
} from './capability-guard.service';
import { OUT_OF_SCOPE_CAPABILITIES } from '../entities/hardening.entity';
import {
  HealthRecordBoundaryController,
  SubscriptionBoundaryController,
  UnsupportedCapabilityController,
  UnsupportedServiceTypeController,
} from '../controllers/scope-boundary.controller';
import { ConsentBoundaryService } from './consent-boundary.service';
import { ApprovalGuardService } from './approval-guard.service';
import { NotificationTemplateResolverService } from './notification-template-resolver.service';
import { UnconfiguredPaymentGateway } from './payment-gateway.adapter';
import { PaymentGatewayReadinessService } from './payment-gateway-readiness.service';
import { CaseConsent } from '../entities/service-case.entity';
import { CommerceHarness } from '../../consultation-commerce/testing/commerce-harness';
import { CommercePolicyService } from '../../consultation-commerce/services/policy.service';
import { FreeTrialService } from '../../consultation-commerce/services/trial.service';
import { SubscriptionService } from '../../consultation-commerce/services/subscription.service';
import { SubscriptionGatewayService } from '../../consultation-commerce/services/subscription-gateway.service';
import { WalletService } from '../../consultation-commerce/services/wallet.service';
import type { DataSource, EntityManager } from 'typeorm';

const CAPABILITIES = OUT_OF_SCOPE_CAPABILITIES;
const COMMERCE_NOW = new Date('2026-11-07T10:00:00Z');

function makeCommerce() {
  const harness = new CommerceHarness();
  const policies = new CommercePolicyService();
  const trials = new FreeTrialService(policies);
  const wallet = new WalletService();
  const subscriptions = new SubscriptionService(policies, trials, wallet);
  const dataSource = {
    transaction: (work: (manager: EntityManager) => Promise<unknown>) =>
      harness.manager.transaction(work),
  } as unknown as DataSource;
  const gateway = new SubscriptionGatewayService(
    dataSource,
    subscriptions,
    policies,
  );
  return { harness, policies, trials, subscriptions, gateway };
}

async function seedCommerce(
  ctx: ReturnType<typeof makeCommerce>,
): Promise<void> {
  await ctx.policies.seedDefaults(
    ctx.harness.manager,
    'system-actor',
    COMMERCE_NOW,
  );
  await ctx.subscriptions.seedPlans(
    ctx.harness.manager,
    'system-actor',
    COMMERCE_NOW,
  );
}

const patient: AuthenticatedUser = {
  sub: 'patient-1',
  user_id: 'patient-1',
  role: UserRole.PATIENT,
  permissions: [],
};
const admin: AuthenticatedUser = {
  sub: 'admin-1',
  user_id: 'admin-1',
  role: UserRole.ADMIN,
  permissions: ['service_case.admin.manage'],
};

function makeContext() {
  const harness = createInMemoryHarness();
  const rls = {
    withService: (
      _service: string,
      work: (manager: unknown) => Promise<unknown>,
    ) => work(harness.manager),
    withAdmin: (
      _actor: unknown,
      work: (manager: unknown) => Promise<unknown>,
    ) => work(harness.manager),
    applyActor: jest.fn().mockResolvedValue(undefined),
  } as unknown as RlsContextService;
  const audit = {
    log: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;
  const logs = new StructuredLogService();
  const metrics = new OperationalMetricsService(rls);
  const capabilities = new CapabilityGuardService(
    harness.dataSource,
    rls,
    audit,
    metrics,
    logs,
  );
  const healthRecords = new HealthRecordBoundaryService(capabilities);
  const config = {
    get: (key: string) =>
      key === 'NODE_ENV' && process.env.NODE_ENV === 'production'
        ? 'production'
        : undefined,
  } as unknown as ConfigService;
  const templates = new NotificationTemplateResolverService(metrics);
  const notifications = {
    create: jest.fn().mockResolvedValue({}),
  } as unknown as NotificationCreatorService;
  const outbox = new CaseOutboxService(
    harness.dataSource,
    rls,
    notifications,
    metrics,
    capabilities,
    templates,
    logs,
  );
  const controllers = {
    health: new HealthRecordBoundaryController(capabilities, healthRecords),
    unsupported: new UnsupportedCapabilityController(
      capabilities,
      healthRecords,
    ),
    subscriptions: new SubscriptionBoundaryController(
      capabilities,
      healthRecords,
    ),
    serviceTypes: new UnsupportedServiceTypeController(
      capabilities,
      healthRecords,
    ),
  };
  return {
    harness,
    rls,
    audit,
    logs,
    metrics,
    capabilities,
    healthRecords,
    config,
    templates,
    outbox,
    controllers,
  };
}

async function expectCapabilityDenied(
  promise: Promise<unknown>,
): Promise<void> {
  try {
    await promise;
    throw new Error('expected CAPABILITY_OUT_OF_SCOPE denial');
  } catch (error) {
    expect(error).toBeInstanceOf(NotImplementedException);
    const response = (error as NotImplementedException).getResponse();
    expect(response).toMatchObject({ error_code: 'CAPABILITY_OUT_OF_SCOPE' });
  }
}

function consent(overrides: Partial<CaseConsent> = {}): CaseConsent {
  return {
    status: 'granted',
    revoked_at: null,
    granted_at: new Date(Date.now() - 1000),
    expires_at: new Date(Date.now() + 60_000),
    approval_status: 'legal_approved',
    purpose: 'case_messaging',
    scopes: ['case_messaging'],
    ...overrides,
  } as CaseConsent;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'))
      out.push(full);
  }
  return out;
}

const repoRoot = join(__dirname, '..', '..', '..', '..');

describe('D-10 / D-14 — technically enforced out-of-scope boundary', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalKey = process.env.MEDICAL_DATA_KEY;
  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalKey === undefined) delete process.env.MEDICAL_DATA_KEY;
    else process.env.MEDICAL_DATA_KEY = originalKey;
  });

  it('1. denies Health Record list for patient with an audited 501', async () => {
    const ctx = makeContext();
    await expectCapabilityDenied(
      ctx.controllers.health.list(patient, 'case-1', 'corr-1'),
    );
    expect(ctx.harness.repository('CapabilityDenial')).toHaveLength(1);
    const auditLog = Reflect.get(ctx.audit, 'log') as unknown as jest.Mock;
    expect(auditLog.mock.calls.length).toBeGreaterThan(0);
  });

  it('2. denies Health Record detail for caregiver/admin paths', async () => {
    const ctx = makeContext();
    await expectCapabilityDenied(
      ctx.controllers.health.detail(admin, 'case-1', 'corr-2'),
    );
    expect(ctx.harness.repository('CapabilityDenial')[0].actor_user_id).toBe(
      'admin-1',
    );
  });

  it('3. denies Health Record write even for super-admin-like actor', async () => {
    const ctx = makeContext();
    const actor: AuthenticatedUser = {
      sub: 'sa-1',
      user_id: 'sa-1',
      role: UserRole.SUPER_ADMIN,
      permissions: ['service_case.admin.manage'],
    };
    await expectCapabilityDenied(
      ctx.controllers.health.create(actor, 'case-1', 'corr-3'),
    );
  });

  it('4. denies health-record purpose/scope in consent boundary', async () => {
    const ctx = makeContext();
    const boundary = new ConsentBoundaryService(ctx.capabilities);
    expect(
      boundary.isActive(
        consent({
          purpose: 'future_health_record_review',
          scopes: ['health_record_summary'],
        }),
      ),
    ).toBe(false);
    await expectCapabilityDenied(
      boundary.assertScope(consent(), 'health_record_read', patient, {
        caseId: 'case-1',
      }),
    );
  });

  it('5. denies health-record event patterns in the outbox', async () => {
    const ctx = makeContext();
    await expectCapabilityDenied(
      ctx.outbox.enqueue(ctx.harness.manager, {
        eventType: 'case.health_record.read',
        caseId: 'case-1',
        recipientUserId: 'patient-1',
        dedupeKey: 'health-1',
      }),
    );
  });

  it('6. denies unsupported service types via the server guard', async () => {
    const ctx = makeContext();
    await expectCapabilityDenied(
      ctx.capabilities.assertServiceTypeSupported(
        'medication_review',
        patient,
        {
          source: 'case.create',
        },
      ),
    );
    await expect(
      ctx.capabilities.assertServiceTypeSupported('text_consultation', patient),
    ).resolves.toBeUndefined();
  });

  it('7. denies the REMAINING D-14 capabilities and serves subscription for real', async () => {
    const ctx = makeContext();
    await expectCapabilityDenied(
      ctx.controllers.unsupported.medicationReview(patient, 'case-1'),
    );
    await expectCapabilityDenied(
      ctx.controllers.unsupported.realtime(patient, 'case-1'),
    );
    await expectCapabilityDenied(
      ctx.controllers.unsupported.voice(patient, 'case-1'),
    );
    await expectCapabilityDenied(
      ctx.controllers.unsupported.video(patient, 'case-1'),
    );

    const commerce = makeCommerce();
    await seedCommerce(commerce);
    // Real endpoint: empty until the owner approves Pro prices/duration.
    await expect(commerce.gateway.plans()).resolves.toEqual([]);
    const boundarySource = readFileSync(
      join(
        repoRoot,
        'src/modules/service-case/controllers/subscription-boundary.controller.ts',
      ),
      'utf8',
    );
    expect(boundarySource).not.toContain("deny('subscription'");
    expect(boundarySource).toContain('SubscriptionGatewayService');
  });

  it('8. subscription is converged; other service types stay default-deny', async () => {
    const ctx = makeContext();
    await expectCapabilityDenied(
      ctx.controllers.serviceTypes.medicationReview(patient),
    );
    await expectCapabilityDenied(
      ctx.controllers.serviceTypes.realtime(patient),
    );
    await expectCapabilityDenied(ctx.controllers.serviceTypes.voice(patient));
    await expectCapabilityDenied(ctx.controllers.serviceTypes.video(patient));

    const commerce = makeCommerce();
    await seedCommerce(commerce);
    await expect(commerce.gateway.plans()).resolves.toHaveLength(0);
    await expect(
      commerce.gateway.serviceTypeDescriptor(),
    ).resolves.toMatchObject({ supported: true, pharmacist_only: true });
    await expect(
      commerce.gateway.subscribe(patient, {
        planKey: 'pro_8',
        orderId: 'missing-order',
      }),
    ).rejects.toThrow('ORDER_NOT_FOUND_OR_NOT_OWNED');
    commerce.harness.add('ServiceCase', {
      case_id: 'case-other',
      owner_user_id: 'another-patient',
      patient_user_id: 'another-patient',
      status: 'in_consultation',
    });
    await expect(
      commerce.gateway.caseStatus(patient, 'case-other'),
    ).rejects.toThrow('CROSS_PATIENT_ACCESS_DENIED');
  });

  it('9. keeps capability denial deduplicated, FK-safe for missing cases, and metric-visible', async () => {
    const ctx = makeContext();
    const missingCaseId = '00000000-0000-4000-8000-000000000099';
    await expectCapabilityDenied(
      ctx.controllers.unsupported.realtime(patient, missingCaseId, 'corr-9'),
    );
    await expectCapabilityDenied(
      ctx.controllers.unsupported.realtime(patient, missingCaseId, 'corr-9'),
    );
    const denials = ctx.harness.repository('CapabilityDenial');
    expect(denials).toHaveLength(1);
    expect(denials[0].case_id).toBeNull();
    expect(denials[0].metadata).toMatchObject({
      requested_case_id: missingCaseId,
    });
    const snapshot = await ctx.metrics.snapshot();
    expect(snapshot.counts['capability.denied']).toBe(2);
  });

  it('10. declares every out-of-scope capability and no hidden feature flag', () => {
    const ctx = makeContext();
    expect(CAPABILITIES).toContain('health_record_read');
    expect(CAPABILITIES).toContain('medication_review');
    // C-01 option A: subscription is no longer an out-of-scope capability.
    expect(CAPABILITIES).not.toContain('subscription');
    expect(Object.keys(UNSUPPORTED_SERVICE_TYPE_CAPABILITY)).toEqual([
      'medication_review',
      'realtime_consultation',
      'voice_consultation',
      'video_consultation',
    ]);
    expect(
      UNSUPPORTED_EVENT_PATTERNS.some(([re]) => re.test('subscription')),
    ).toBe(false);
    expect(UNSUPPORTED_EVENT_PATTERNS.length).toBeGreaterThanOrEqual(5);
    expect(ALLOWED_EVENT_PREFIXES).toContain('case');
    expect(ALLOWED_EVENT_PREFIXES).toContain('subscription');
    const guardSource = readFileSync(
      join(
        repoRoot,
        'src/modules/service-case/services/capability-guard.service.ts',
      ),
      'utf8',
    );
    expect(guardSource).not.toMatch(
      /FEATURE_FLAG|process\.env\.[A-Z_]*FEATURE/i,
    );
    expect(guardSource).toContain('default-deny');
    void ctx;
  });

  it('11. creates no Health Record entity, repository, API or table', () => {
    const allTs = sourceFiles(join(repoRoot, 'src')).map((file) =>
      readFileSync(file, 'utf8'),
    );
    const combined = allTs.join('\n');
    expect(combined).not.toMatch(/class HealthRecord\b/);
    expect(combined).not.toMatch(/@Entity\([^)]*health_records/);
    expect(combined).not.toMatch(/CREATE TABLE[^\n]*health_records/i);
    const migrations = readdirSync(join(repoRoot, 'src/migrations'))
      .filter((name) => name.endsWith('.ts'))
      .map((name) =>
        readFileSync(join(repoRoot, 'src/migrations', name), 'utf8'),
      )
      .join('\n');
    expect(migrations).not.toMatch(/CREATE TABLE[^\n]*health_records/i);
  });

  it('12. fails closed on production approval/gateway/legal defaults', () => {
    process.env.NODE_ENV = 'production';
    const ctx = makeContext();
    const approval = new ApprovalGuardService(ctx.config);
    expect(() =>
      approval.assertProductApproved(
        { approval_status: 'engineering_validated' },
        'CATALOG_NOT_PRODUCT_APPROVED',
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      approval.assertLegalApproved(
        { approval_status: 'awaiting_legal_approval' },
        'CONSENT_NOT_LEGALLY_APPROVED',
      ),
    ).toThrow(ForbiddenException);
    const gateway = new PaymentGatewayReadinessService(
      new UnconfiguredPaymentGateway(),
      ctx.config,
      ctx.logs,
    );
    expect(gateway.inspect().configured).toBe(false);
    expect(() => gateway.onModuleInit()).toThrow(ServiceUnavailableException);
    const boundary = new ConsentBoundaryService(ctx.capabilities);
    expect(
      boundary.isActive(consent({ approval_status: 'engineering_validated' })),
    ).toBe(false);
  });

  it('13. keeps structured logs and metrics free of PHI/secrets/raw bodies', async () => {
    const ctx = makeContext();
    const payload = ctx.logs.payloadForTest({
      event: 'boundary.test',
      caseId: 'case-1',
      question: 'private symptom',
      token: 'Bearer eyJhbGciOi',
      body: 'raw request body',
      health_record_summary: 'diagnosis',
      password: 'secret',
    });
    expect(payload).not.toContain('private symptom');
    expect(payload).not.toContain('Bearer');
    expect(payload).not.toContain('raw request body');
    expect(payload).not.toContain('diagnosis');
    expect(payload).toContain('boundary.test');
    await expect(
      ctx.metrics.increment(
        ctx.harness.manager,
        'unknown.high.cardinality' as never,
      ),
    ).rejects.toThrow('UNKNOWN_METRIC_KEY');
  });
});
