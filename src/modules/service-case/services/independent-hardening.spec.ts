import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

import { AuditService } from '../../audit/services/audit.service';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { createInMemoryHarness } from '../testing/in-memory-data-source';
import { CaseConsent } from '../entities/service-case.entity';
import {
  CreateCaseDto,
  GrantConsentDto,
  PaymentVerifyDto,
  AttachmentDto,
} from '../dto/case.dto';
import { CaseOutboxService } from './outbox.service';
import {
  OperationalMetricsService,
  METRIC_KEYS,
  type MetricKey,
} from './operational-metrics.service';
import { StructuredLogService } from './structured-log.service';
import {
  CapabilityGuardService,
  HealthRecordBoundaryService,
} from './capability-guard.service';
import { ConsentBoundaryService } from './consent-boundary.service';
import { ApprovalGuardService } from './approval-guard.service';
import { NotificationTemplateResolverService } from './notification-template-resolver.service';
import { OperationalReadinessService } from './operational-readiness.service';
import { PaymentGatewayReadinessService } from './payment-gateway-readiness.service';
import { AttachmentCryptoService } from './attachment-crypto.service';
import { MalwareScannerContractService } from './malware-scanner.adapter';
import { PolicyRegistryService } from './policy-registry.service';
import { UnconfiguredPaymentGateway } from './payment-gateway.adapter';
import { safeMetadata } from './helpers';

const actor: AuthenticatedUser = {
  sub: 'p1',
  user_id: 'p1',
  role: UserRole.PATIENT,
  permissions: [],
};
const repoRoot = join(__dirname, '..', '..', '..', '..');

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
  const gatewayReadiness = new PaymentGatewayReadinessService(
    new UnconfiguredPaymentGateway(),
    config,
    logs,
  );
  const dataSource = {
    ...harness.dataSource,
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
  const approval = new ApprovalGuardService(config);
  const consentBoundary = new ConsentBoundaryService(capabilities);
  const crypto = new AttachmentCryptoService(new EncryptionService());
  const scanner = new MalwareScannerContractService();
  const policies = new PolicyRegistryService();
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
    gatewayReadiness,
    dataSource,
    readiness,
    approval,
    consentBoundary,
    crypto,
    scanner,
    policies,
    notifications,
    outbox,
  };
}

describe('Independent finalization — workstreams C through N', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalKey = process.env.MEDICAL_DATA_KEY;
  beforeEach(() => {
    process.env.MEDICAL_DATA_KEY = 'a'.repeat(64);
  });
  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalKey === undefined) delete process.env.MEDICAL_DATA_KEY;
    else process.env.MEDICAL_DATA_KEY = originalKey;
  });

  it('C: redacts PHI/token/secret/body-like values and classifies errors', () => {
    const safe = safeMetadata({
      case_id: 'case-1',
      question: 'private symptom',
      answer: 'private answer',
      token: 'Bearer eyJhbGciOi',
      password: 'hunter2',
      body: 'raw request body',
      health_record_summary: 'diagnosis',
      content: 'file bytes',
      long_value: 'x'.repeat(200),
      nested: { question: 'hidden' },
    });
    expect(safe.case_id).toBe('case-1');
    expect(safe.question).toBeUndefined();
    expect(safe.answer).toBeUndefined();
    expect(safe.token).toBeUndefined();
    expect(safe.password).toBeUndefined();
    expect(safe.body).toBeUndefined();
    expect(safe.health_record_summary).toBeUndefined();
    expect(safe.content).toBeUndefined();
    expect(safe.nested).toBeUndefined();
    expect(safe.long_value).toBe('[redacted]');
    const logs = new StructuredLogService();
    expect(
      logs.classify(Object.assign(new Error('x'), { code: '23505' })),
    ).toBe('conflict');
    expect(logs.classify(new ForbiddenException('x'))).toBe('authorization');
    expect(
      logs.classify(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })),
    ).toBe('timeout');
  });

  it('C: metric keys are closed, bounded-cardinality and unique', async () => {
    const ctx = makeContext();
    expect(new Set(METRIC_KEYS).size).toBe(METRIC_KEYS.length);
    for (const key of METRIC_KEYS) {
      expect(key).toMatch(/^[a-z][a-z0-9_.]*$/);
      expect(key).not.toMatch(/patient|case-\d|token|secret/i);
    }
    await expect(
      ctx.metrics.increment(ctx.harness.manager, 'unknown.key' as MetricKey),
    ).rejects.toThrow('UNKNOWN_METRIC_KEY');
  });

  it('D: payment gateway startup diagnostics remain vendor-independent', () => {
    process.env.NODE_ENV = 'test';
    const ctx = makeContext();
    const status = ctx.gatewayReadiness.inspect();
    expect(status.configured).toBe(false);
    expect(status.adapter).toBe('unconfigured');
    expect(status.reason).toBe('PAYMENT_GATEWAY_NOT_CONFIGURED');
    expect(() => ctx.gatewayReadiness.onModuleInit()).not.toThrow();
    expect(ctx.gatewayReadiness.callbackContractKeys()).toContain('signature');
  });

  it('E: attachment crypto separates file/token keys and keeps v1 readable', () => {
    process.env.MEDICAL_DATA_KEY = 'a'.repeat(64);
    const ctx = makeContext();
    const bytes = Buffer.from('independent-test-bytes');
    const cipher = ctx.crypto.encryptFile(bytes);
    expect(cipher.startsWith('v2:')).toBe(true);
    expect(ctx.crypto.decryptFile(cipher).equals(bytes)).toBe(true);
    const payload = {
      attachmentId: 'a1',
      caseId: 'c1',
      userId: 'p1',
      expiresAt: Date.now() + 60_000,
      nonce: 'n1',
    };
    const token = ctx.crypto.signToken(payload);
    expect(ctx.crypto.verifyToken(token).attachmentId).toBe('a1');
    expect(
      ctx.crypto.verifyToken(ctx.crypto.signLegacyToken(payload)).attachmentId,
    ).toBe('a1');
    expect(() => ctx.crypto.verifyToken(`${token}tampered`)).toThrow();
    expect(() => ctx.crypto.decryptFile(token)).toThrow(
      'ATTACHMENT_DECRYPTION_FAILED',
    );
    const legacy = new EncryptionService().encrypt(bytes.toString('base64'));
    expect(ctx.crypto.decryptFile(legacy).equals(bytes)).toBe(true);
  });

  it('E: scanner taxonomy fails closed on every ambiguous/non-clean result', () => {
    const ctx = makeContext();
    for (const status of [
      'infected',
      'unsupported',
      'timeout',
      'unavailable',
      'invalid_response',
      'authentication_failure',
      'internal_error',
    ]) {
      const result = ctx.scanner.validate({
        status,
        resultCode: status.toUpperCase(),
      });
      expect(result.status).toBe(status);
      expect(() => ctx.scanner.assertClean(result)).toThrow(
        BadRequestException,
      );
    }
    expect(ctx.scanner.validate(null).resultCode).toBe(
      'INVALID_SCANNER_RESPONSE',
    );
    expect(ctx.scanner.validate({ status: 'unknown' }).status).toBe(
      'invalid_response',
    );
    expect(ctx.scanner.validate({ status: 'clean' }).resultCode).toBe(
      'CLEAN_WITHOUT_DIGEST',
    );
    expect(
      ctx.scanner.validate({ status: 'clean', digest: 'a'.repeat(64) }).status,
    ).toBe('clean');
  });

  it('F/G: policy validation rejects invented values and snapshots are reproducible', async () => {
    const ctx = makeContext();
    expect(() => ctx.policies.validate('unknown', {})).toThrow(
      'POLICY_KEY_NOT_SUPPORTED',
    );
    expect(() =>
      ctx.policies.validate('scanner', {
        policy_version: 'v1',
        max_attempts: 2,
        lease_seconds: 30,
        fail_closed: false,
      }),
    ).toThrow('POLICY_INVALID');
    const config = {
      policy_version: 'v1',
      max_attempts: 2,
      lease_seconds: 30,
      fail_closed: true,
    };
    expect(() => ctx.policies.validate('scanner', config)).not.toThrow();
    ctx.harness.add('ServicePolicy', {
      domain: 'pharmacist_services',
      key: 'scanner',
      version: 1,
      active: true,
      config,
      effective_from: new Date('2026-01-01T00:00:00Z'),
      validation_status: 'validated',
    });
    const a = await ctx.policies.snapshot(
      ctx.harness.manager,
      new Date('2026-11-06T00:00:00Z'),
    );
    const b = await ctx.policies.snapshot(
      ctx.harness.manager,
      new Date('2026-11-06T00:00:00Z'),
    );
    expect(a.policies.scanner.config_hash).toBe(b.policies.scanner.config_hash);
    expect(a.policies.scanner.version).toBe(1);
  });

  it('G/H: approval separation and consent state fail closed without legal wording', async () => {
    const ctx = makeContext();
    expect(ctx.consentBoundary.isActive(consent())).toBe(true);
    expect(ctx.consentBoundary.isActive(consent({ status: 'withdrawn' }))).toBe(
      false,
    );
    expect(
      ctx.consentBoundary.isActive(consent({ revoked_at: new Date() })),
    ).toBe(false);
    expect(
      ctx.consentBoundary.isActive(
        consent({ expires_at: new Date(Date.now() - 1) }),
      ),
    ).toBe(false);
    await expect(
      ctx.consentBoundary.assertScope(
        consent({ scopes: ['case_messaging'] }),
        'other_scope',
        actor,
      ),
    ).rejects.toThrow('CONSENT_SCOPE_NOT_GRANTED');
    expect(() =>
      ctx.approval.assertProductApproved(
        { approval_status: 'engineering_validated' },
        'CATALOG',
      ),
    ).not.toThrow();
    process.env.NODE_ENV = 'production';
    const prodConfig = {
      get: (key: string) => (key === 'NODE_ENV' ? 'production' : undefined),
    } as unknown as ConfigService;
    const prodApproval = new ApprovalGuardService(prodConfig);
    expect(() =>
      prodApproval.assertProductApproved(
        { approval_status: 'engineering_validated' },
        'CATALOG',
      ),
    ).toThrow('PRODUCT_APPROVAL_REQUIRED');
  });

  it('I: missing approved templates are truthful failed/retryable events', async () => {
    const ctx = makeContext();
    const missing = await ctx.templates.recordMissing(
      ctx.harness.manager,
      'case.created',
    );
    expect(missing.configured).toBe(false);
    expect(missing.reason).toBe('NOTIFICATION_TEMPLATE_NOT_APPROVED');
    expect(missing.retryable).toBe(true);
    expect(
      (await ctx.metrics.snapshot()).counts['notification.template_missing'],
    ).toBe(1);
    const configured = ctx.templates.resolve('case.created', null, {
      template_version: 'test-v1',
      templates: { 'case.created': { subject: 'test', body: 'test' } },
    });
    expect(configured.configured).toBe(true);
    expect(configured.version).toBe('test-v1');
  });

  it('J: readiness axes are separated and no monitoring decision is invented', async () => {
    const ctx = makeContext();
    expect(ctx.readiness.liveness().status).toBe('alive');
    expect((await ctx.readiness.technicalHealth()).status).toBe('ok');
    const dependencies = await ctx.readiness.dependencyHealth();
    expect(dependencies.payment_gateway.status).toBe('blocked');
    expect(dependencies.malware_scanner.status).toBe('blocked');
    expect(dependencies.notification_templates.status).toBe('blocked');
    expect(dependencies.monitoring_stack.status).toBe('not_authorized');
    expect(ctx.readiness.operationalReadiness().status).toBe('blocked');
    const axes = ctx.readiness.releaseReadiness();
    expect(axes.backend_core.status).toBe('ok');
    expect(axes.production.status).toBe('not_authorized');
    expect(axes.full_integration.status).toBe('blocked');
  });

  it('K: additive migration and runtime evidence are machine-readable', () => {
    const migration = readFileSync(
      join(
        repoRoot,
        'src/migrations/1799900002002-PharmacistIndependentHardening.ts',
      ),
      'utf8',
    );
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS');
    expect(migration).toContain('CREATE TABLE service_case.capability_denials');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).toContain('public async down');
    expect(migration).not.toMatch(/INSERT INTO service_case\.pricing_configs/i);
    interface RuntimeEvidence {
      migration: { empty: { migrations: number } };
      schema: { tables: number; forced_rls_tables: number };
      independent_hardening: { capability_denials_forced_rls: boolean };
      consultation_commerce: {
        tables: number;
        forced_rls_tables: number;
        undecided_pro_plans: number;
      };
      error?: string;
    }
    const evidence = JSON.parse(
      readFileSync(
        join(repoRoot, 'qa/pharmacist-services-runtime-evidence.json'),
        'utf8',
      ),
    ) as RuntimeEvidence;
    expect(evidence.migration.empty.migrations).toBe(73);
    expect(evidence.schema.tables).toBe(35);
    expect(evidence.schema.forced_rls_tables).toBe(35);
    expect(evidence.independent_hardening.capability_denials_forced_rls).toBe(
      true,
    );
    expect(evidence.error).toBeUndefined();
    expect(evidence.consultation_commerce.tables).toBe(19);
    expect(evidence.consultation_commerce.forced_rls_tables).toBe(19);
    expect(evidence.consultation_commerce.undecided_pro_plans).toBe(3);
  });

  it('L: OpenAPI compatibility and DTO validation are covered', async () => {
    const spec = readFileSync(
      join(repoRoot, 'openapi/openapi-v1.yaml'),
      'utf8',
    );
    expect(spec).toContain('/pharmacist-services/admin/release-readiness');
    expect(spec).toContain('/service-cases/{id}/health-records');
    expect(spec).toContain('CAPABILITY_OUT_OF_SCOPE');
    expect(spec).toContain("'501':");
    expect(spec).not.toContain('/service-cases/{id}/health-records/336699');
    const badCreate = plainToInstance(CreateCaseDto, {
      question: '',
      priority: 'unknown',
    });
    const badConsent = plainToInstance(GrantConsentDto, {
      purpose: '',
      scopes: 'not-array',
      requestedTtlMinutes: 0,
    });
    const badPayment = plainToInstance(PaymentVerifyDto, {
      paymentReference: 'short',
    });
    const badAttachment = plainToInstance(AttachmentDto, {
      declaredMimeType: '',
      fileName: '',
      contentBase64: '',
    });
    expect((await validate(badCreate)).length).toBeGreaterThan(0);
    expect((await validate(badConsent)).length).toBeGreaterThan(0);
    expect((await validate(badPayment)).length).toBeGreaterThan(0);
    expect((await validate(badAttachment)).length).toBeGreaterThan(0);
  });

  it('M: quality-gate evidence exists and contains no credential/secret', () => {
    const qaDir = join(repoRoot, 'qa');
    const names = readdirSync(qaDir).filter((name) => name.endsWith('.json'));
    expect(names).toContain('independent-execution-matrix.json');
    expect(names).toContain('independent-finalization-evidence.json');
    const evidence = readFileSync(
      join(qaDir, 'independent-finalization-evidence.json'),
      'utf8',
    );
    expect(evidence).not.toMatch(
      /ghp_|github_pat_|BEGIN [A-Z ]*PRIVATE KEY|password\s*[:=]/i,
    );
    expect(evidence).toContain('NOT READY');
  });

  it('N: decision register and release readiness preserve unresolved items', () => {
    const decisions = readFileSync(
      join(repoRoot, 'docs/PHARMACIST_SERVICES_DECISION_REGISTER.md'),
      'utf8',
    );
    const readiness = readFileSync(
      join(repoRoot, 'docs/PHARMACIST_SERVICES_RELEASE_READINESS.md'),
      'utf8',
    );
    for (const id of [
      'D-01',
      'D-02',
      'D-03',
      'D-04',
      'D-05',
      'D-06',
      'D-07',
      'D-08',
      'D-09',
      'D-11',
      'D-12',
      'D-13',
    ]) {
      expect(decisions).toContain(id);
    }
    expect(decisions).toContain('TECHNICALLY ENFORCED');
    expect(decisions).toContain('DEFAULT-DENY');
    expect(readiness).toContain('NOT READY');
    expect(readiness).toContain('Backend Core');
    expect(readiness).toContain('Production');
    expect(readiness).not.toContain('PRODUCTION READY — تمام');
  });
});
