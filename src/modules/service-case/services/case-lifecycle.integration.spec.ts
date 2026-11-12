import { promises as fs } from 'fs';
import type { ConsultationLifecycleService } from '../../consultation-lifecycle/services/lifecycle.service';
import { tmpdir } from 'os';
import { join } from 'path';

import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PharmacistAdminService } from '../../pharmacist-services/services/pharmacist-admin.service';
import { PharmacistAssignmentService } from '../../pharmacist-services/services/assignment.service';
import { PharmacistCaseService } from '../../pharmacist-services/services/pharmacist-case.service';
import { PharmacistEligibilityService } from '../../pharmacist-services/services/eligibility.service';
import {
  CatalogueFixture,
  CleanTestScanner,
  TestGateway,
  type SprintContext,
} from '../testing/sprint-context';
import { MalwareScannerContractService } from './malware-scanner.adapter';
import { StructuredLogService } from './structured-log.service';
import { ServiceCatalogService } from './pricing.service';
import { CatalogAdminService } from './catalog-admin.service';
import { PolicyRegistryService } from './policy-registry.service';
import { CaseWorkflowService } from './workflow.service';
import { CaseOutboxService } from './outbox.service';
import { CaseConversationService } from './conversation.service';
import { CaseAttachmentService } from './attachment.service';
import { AttachmentScanService } from './attachment-scan.service';
import { CasePaymentService } from './payment.service';
import { FinancialLedgerService } from './financial-ledger.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { ServiceCaseService } from './case.service';
import { CaseAccessPolicyService } from './access-policy.service';
import { FileSignatureService } from './file-signature.service';
import { createInMemoryHarness } from '../testing/in-memory-data-source';
import { AttachmentCryptoService } from './attachment-crypto.service';
import {
  CapabilityGuardService,
  HealthRecordBoundaryService,
} from './capability-guard.service';
import { NotImplementedException } from '@nestjs/common';
import { ApprovalGuardService } from './approval-guard.service';
import { ConsentBoundaryService } from './consent-boundary.service';
import type { ConfigService } from '@nestjs/config';

const patient: AuthenticatedUser = {
  sub: 'patient-1',
  user_id: 'patient-1',
  role: UserRole.PATIENT,
};
const otherPatient: AuthenticatedUser = {
  sub: 'patient-2',
  user_id: 'patient-2',
  role: UserRole.PATIENT,
};
const pharmacist: AuthenticatedUser = {
  sub: 'pharmacist-1',
  user_id: 'pharmacist-1',
  role: UserRole.PHARMACIST,
};
const admin: AuthenticatedUser = {
  sub: 'admin-1',
  user_id: 'admin-1',
  role: UserRole.ADMIN,
  permissions: [
    'service_case.admin.manage',
    'service_case.catalog.manage',
    'service_case.finance.manage',
  ],
};
const KEY = 'c'.repeat(64);
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);

async function buildContext(): Promise<SprintContext> {
  const harness = createInMemoryHarness();
  // Unit SQL boundary double, not PostgreSQL/authorization acceptance evidence.
  harness.queryImpl.current = (sql) =>
    Promise.resolve(
      sql.includes('provider_is_eligible') ? [{ allowed: true }] : [],
    );
  const tempDir = await fs.mkdtemp(join(tmpdir(), 'yara-sprint1-'));
  const auditLog = jest.fn().mockResolvedValue(undefined);
  const outboxEnqueue = jest.fn().mockResolvedValue(undefined);
  const applyActor = jest.fn().mockResolvedValue(undefined);
  const audit = { log: auditLog } as unknown as AuditService;
  const outbox = { enqueue: outboxEnqueue } as unknown as CaseOutboxService;
  const rls = {
    applyActor,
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
  const encryption = new EncryptionService();
  const signatures = new FileSignatureService();
  const access = new CaseAccessPolicyService();
  const catalog = new ServiceCatalogService();
  const policyRegistry = new PolicyRegistryService();
  const metrics = new OperationalMetricsService(rls);
  const ledger = new FinancialLedgerService();
  const lifecycle = {
    consumeOnAcceptanceWithinTransaction: jest
      .fn()
      .mockResolvedValue({ skipped: true }),
  } as unknown as ConsultationLifecycleService;
  const completionHook = {
    onCaseCompleted: jest.fn().mockResolvedValue(undefined),
  };
  const workflow = new CaseWorkflowService(
    harness.dataSource,
    audit,
    rls,
    outbox,
    metrics,
    completionHook,
  );
  const conversation = new CaseConversationService(
    harness.dataSource,
    encryption,
    access,
    workflow,
    audit,
    outbox,
    rls,
  );
  const catalogAdmin = new CatalogAdminService(
    harness.dataSource,
    audit,
    rls,
    new PolicyRegistryService(),
  );
  const cases = new ServiceCaseService(
    harness.dataSource,
    encryption,
    access,
    workflow,
    conversation,
    catalog,
    audit,
    rls,
    policyRegistry,
    metrics,
    {
      assertServiceTypeSupported: jest.fn().mockResolvedValue(undefined),
      assertEventTypeSupported: jest.fn().mockResolvedValue(undefined),
    } as unknown as CapabilityGuardService,
    new HealthRecordBoundaryService({
      assertSupported: jest
        .fn()
        .mockRejectedValue(
          new NotImplementedException('HEALTH_RECORD_ACCESS_OUT_OF_SCOPE'),
        ),
    } as unknown as CapabilityGuardService),
    new ApprovalGuardService({
      get: () => undefined,
    } as unknown as ConfigService),
    {
      isActive: () => true,
    } as unknown as ConsentBoundaryService,
    {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    } as unknown as StructuredLogService,
  );
  const gateway = new TestGateway();
  const scanner = new CleanTestScanner();
  const scanService = new AttachmentScanService(
    scanner,
    rls,
    audit,
    policyRegistry,
    metrics,
    new MalwareScannerContractService(),
    new StructuredLogService(),
  );
  const payments = new CasePaymentService(
    harness.dataSource,
    gateway,
    access,
    workflow,
    audit,
    outbox,
    rls,
    ledger,
    policyRegistry,
    metrics,
  );
  const attachments = new CaseAttachmentService(
    harness.dataSource,
    signatures,
    access,
    audit,
    rls,
    scanService,
    metrics,
    new AttachmentCryptoService(encryption),
  );
  const eligibility = new PharmacistEligibilityService();
  const assignment = new PharmacistAssignmentService(
    harness.dataSource,
    eligibility,
    workflow,
    outbox,
    audit,
    rls,
    metrics,
    lifecycle,
  );
  const adminService = new PharmacistAdminService(
    harness.dataSource,
    rls,
    audit,
    encryption,
    signatures,
    payments,
    workflow,
    eligibility,
  );
  const workspace = new PharmacistCaseService(
    harness.dataSource,
    rls,
    access,
    encryption,
    conversation,
    assignment,
  );

  const fixture = new CatalogueFixture(harness, catalogAdmin, admin);
  const serviceTypeId = await fixture.seed(tempDir);

  harness.add('User', {
    user_id: pharmacist.user_id,
    role: UserRole.PHARMACIST,
    status: 'active',
  });
  harness.add('Pharmacist', {
    pharmacist_id: 'canonical-pharmacist-1',
    user_id: pharmacist.user_id,
  });
  const provider = await adminService.createProvider(admin, {
    userId: pharmacist.user_id,
    maxActiveCases: 5,
    freeFormEnabled: true,
    specialties: [],
  });
  await adminService.addCredential(admin, provider.provider_profile_id, {
    credentialType: 'license',
    declaredMimeType: 'image/png',
    contentBase64: PNG.toString('base64'),
  });
  const credential = harness.repository('PharmacistCredential')[0];
  await adminService.verifyCredential(
    admin,
    provider.provider_profile_id,
    credential.credential_id as string,
    true,
  );
  await adminService.setProviderStatus(admin, provider.provider_profile_id, {
    status: 'verified',
    acceptingCases: true,
  });
  await adminService.setCapability(admin, provider.provider_profile_id, {
    topicId: fixture.topicId,
    intentId: fixture.intentId,
    active: true,
  });
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await adminService.setAvailability(admin, provider.provider_profile_id, {
      weekday,
      startMinute: 0,
      endMinute: 1440,
    });
  }
  return {
    harness,
    tempDir,
    audit,
    outbox,
    auditLog,
    outboxEnqueue,
    rls,
    encryption,
    signatures,
    access,
    catalog,
    workflow,
    conversation,
    catalogAdmin,
    cases,
    gateway,
    payments,
    attachments,
    scanService,
    scanner,
    eligibility,
    assignment,
    adminService,
    workspace,
    fixture,
    serviceTypeId,
  };
}

describe('Sprint 1 backend — REAL domain services, end-to-end pharmacist consultation', () => {
  let previousKey: string | undefined;
  beforeAll(() => {
    previousKey = process.env.MEDICAL_DATA_KEY;
    process.env.MEDICAL_DATA_KEY = KEY;
  });
  afterAll(() => {
    if (previousKey === undefined) delete process.env.MEDICAL_DATA_KEY;
    else process.env.MEDICAL_DATA_KEY = previousKey;
  });

  it('runs Draft → Payment → Queue → Accept → Messages → Follow-up → Final answer → Completion → Feedback', async () => {
    const ctx = await buildContext();
    try {
      const draft = await ctx.cases.createDraft(
        patient,
        {
          serviceTypeKey: 'text_consultation',
          topicId: ctx.fixture.topicId,
          intentId: ctx.fixture.intentId,
          question: 'سوال عادی بیمار درباره اورژانس و دارو', // keyword alone is NOT a diagnosis
          answers: {},
          priority: 'standard',
        },
        'draft-1',
        'request-1',
      );
      expect(draft.status).toBe('draft');
      expect(draft.price_snapshot?.amount_minor).toBe(250000);
      // Launch-readiness: the 72-hour post-closure access window must be
      // explicitly recorded; legacy rows without it fail closed.
      const accessExpiry = new Date(Date.now() + 72 * 60 * 60 * 1000);
      draft.access_expires_at = accessExpiry;
      for (const row of ctx.harness.repository('ServiceCase')) {
        row.access_expires_at = accessExpiry;
      }
      const replay = await ctx.cases.createDraft(
        patient,
        {
          serviceTypeKey: 'text_consultation',
          topicId: ctx.fixture.topicId,
          intentId: ctx.fixture.intentId,
          question: 'سوال عادی بیمار',
          answers: {},
        },
        'draft-1',
      );
      expect(replay.case_id).toBe(draft.case_id);

      // D-10: health-record consent is technically denied, not merely documented.
      await expect(
        ctx.cases.grantConsent(draft.case_id, patient, {
          purpose: 'future_health_record_review',
          scopes: ['health_record_summary'],
          requestedTtlMinutes: 1000,
        }),
      ).rejects.toThrow('HEALTH_RECORD_ACCESS_OUT_OF_SCOPE');
      // Consent remains case-scoped, bounded and revocable for approved purposes.
      const consent = await ctx.cases.grantConsent(draft.case_id, patient, {
        purpose: 'case_messaging',
        scopes: ['case_messaging'],
        requestedTtlMinutes: 1000,
      });
      expect(
        new Date(consent.expires_at).getTime() -
          new Date(consent.granted_at).getTime(),
      ).toBeLessThanOrEqual(60 * 60_000);
      const revoked = await ctx.cases.revokeConsent(
        draft.case_id,
        consent.consent_id,
        patient,
      );
      expect(revoked.status).toBe('withdrawn');

      // Private encrypted attachment + short-lived signed URL.
      const attachment = await ctx.attachments.upload(draft.case_id, patient, {
        declaredMimeType: 'image/png',
        fileName: 'prescription.png',
        contentBase64: PNG.toString('base64'),
        idempotencyKey: 'attachment-1',
      });
      const replayAttachment = await ctx.attachments.upload(
        draft.case_id,
        patient,
        {
          declaredMimeType: 'image/png',
          fileName: 'prescription.png',
          contentBase64: PNG.toString('base64'),
          idempotencyKey: 'attachment-1',
        },
      );
      expect(replayAttachment.attachment_id).toBe(attachment.attachment_id);
      await ctx.scanService.runPending();
      const signed = await ctx.attachments.signedUrl(
        draft.case_id,
        attachment.attachment_id,
        patient,
      );
      const token = new URL(signed.url, 'http://localhost').searchParams.get(
        'token',
      ) as string;
      const file = await ctx.attachments.download(
        draft.case_id,
        attachment.attachment_id,
        patient,
        token,
      );
      expect(file.bytes.equals(PNG)).toBe(true);
      await expect(
        ctx.attachments.download(
          draft.case_id,
          attachment.attachment_id,
          otherPatient,
          token,
        ),
      ).rejects.toThrow('ATTACHMENT_TOKEN_SCOPE_MISMATCH');

      await ctx.cases.submit(draft.case_id, patient);
      const payment = await ctx.payments.initiate(
        draft.case_id,
        patient,
        'pay-1',
      );
      const verified = await ctx.payments.verify(draft.case_id, patient, {
        paymentReference: payment.payment_reference,
        status: 'verified',
      });
      expect(verified.caseStatus).toBe('awaiting_assignment');
      expect(ctx.harness.repository('CasePayment')[0].status).toBe('succeeded');

      const offer = await ctx.assignment.assignNext(draft.case_id);
      expect(offer?.provider_user_id).toBe(pharmacist.user_id);
      await expect(
        ctx.workspace.detail(draft.case_id, {
          ...pharmacist,
          user_id: 'other-pharmacist',
          sub: 'other-pharmacist',
        }),
      ).rejects.toThrow('PROVIDER_NOT_ASSIGNED');

      await ctx.workspace.accept(draft.case_id, pharmacist);
      await expect(
        ctx.workspace.sendMessage(
          draft.case_id,
          pharmacist,
          'must not send after withdrawal',
        ),
      ).rejects.toThrow('CURRENT_CASE_SCOPED_CONSENT_REQUIRED');
      await ctx.cases.grantConsent(draft.case_id, patient, {
        purpose: 'case_messaging',
        scopes: ['case_messaging'],
        requestedTtlMinutes: 60,
      });
      await ctx.workspace.sendMessage(
        draft.case_id,
        pharmacist,
        'سلام، در خدمتم',
        'ph-msg-1',
      );
      await ctx.workspace.followUp(
        draft.case_id,
        pharmacist,
        'لطفاً نام دارو را بفرستید',
      );
      await ctx.conversation.patientReply(
        draft.case_id,
        patient,
        'نام دارو: تست',
        'patient-reply-1',
      );
      await ctx.workspace.finalAnswer(
        draft.case_id,
        pharmacist,
        'پاسخ نهایی داروساز',
        'final-1',
      );
      await ctx.conversation.complete(draft.case_id, patient);
      await ctx.cases.feedback(draft.case_id, patient, {
        rating: 5,
        comment: 'ممنون',
      });

      const finalCase = ctx.harness
        .repository('ServiceCase')
        .find((row) => row.case_id === draft.case_id);
      expect(finalCase?.status).toBe('completed');
      expect(finalCase?.final_answer_message_id).toBeTruthy();
      expect(ctx.harness.repository('CaseFeedback')).toHaveLength(1);

      const transcript = await ctx.conversation.listMessages(
        draft.case_id,
        patient,
        1,
        20,
      );
      expect(transcript.total).toBe(4);
      expect(transcript.items.map((item) => item.message_type)).toEqual([
        'text',
        'additional_information_request',
        'patient_reply',
        'final_answer',
      ]);

      const timeline = await ctx.cases.timeline(draft.case_id, patient, 1, 50);
      const eventTypes = timeline.items.map((item) => item.event_type);
      expect(eventTypes).toContain('case.created');
      expect(eventTypes).toContain('payment.verified');
      expect(eventTypes).toContain('message.sent');
      expect(eventTypes).toContain('final_answer.submitted');
      expect(eventTypes).toContain('case.completed');

      const auditCalls = ctx.auditLog.mock.calls as unknown as Array<
        [Record<string, unknown>]
      >;
      const outboxCalls = ctx.outboxEnqueue.mock.calls as unknown as Array<
        [unknown, Record<string, unknown>]
      >;
      const auditPayloads = JSON.stringify(
        auditCalls.map((call) => call[0].payload ?? {}),
      );
      const outboxPayloads = JSON.stringify(
        outboxCalls.map((call) => call[1] ?? {}),
      );
      expect(auditPayloads).not.toContain('سوال عادی بیمار');
      expect(auditPayloads).not.toContain('پاسخ نهایی داروساز');
      expect(outboxPayloads).not.toContain('سوال عادی بیمار');
    } finally {
      await fs.rm(ctx.tempDir, { recursive: true, force: true });
    }
  });

  it('never queues an emergency/out-of-scope topic and never infers emergency from free text', async () => {
    const ctx = await buildContext();
    try {
      const outOfScope = await ctx.catalogAdmin.upsertTopic(admin, {
        key: 'specialist_only',
        nameFa: 'خارج از صلاحیت',
        outOfScope: true,
        active: true,
      });
      const emergency = await ctx.catalogAdmin.upsertTopic(admin, {
        key: 'emergency_topic',
        nameFa: 'موضوع اورژانسی',
        active: true,
      });
      const scoped = await ctx.cases.createDraft(patient, {
        serviceTypeKey: 'text_consultation',
        topicId: outOfScope.topic_id,
        question: 'سوال معمولی',
      });
      await expect(ctx.cases.submit(scoped.case_id, patient)).rejects.toThrow(
        'PHARMACIST_SCOPE_REFERRAL_REQUIRED',
      );
      const urgent = await ctx.cases.createDraft(patient, {
        serviceTypeKey: 'text_consultation',
        topicId: emergency.topic_id,
        question: 'سوال معمولی',
      });
      await expect(ctx.cases.submit(urgent.case_id, patient)).rejects.toThrow(
        'EMERGENCY_SAFETY_PATH_REQUIRED',
      );
      expect(
        ctx.harness
          .repository('ServiceCase')
          .filter(
            (row) =>
              row.case_id === scoped.case_id || row.case_id === urgent.case_id,
          )
          .every((row) => row.status === 'draft'),
      ).toBe(true);
      expect(ctx.harness.repository('CasePayment')).toHaveLength(0);
    } finally {
      await fs.rm(ctx.tempDir, { recursive: true, force: true });
    }
  });

  it('cancels an unpaid draft and supports an audited administrative override', async () => {
    const ctx = await buildContext();
    try {
      const draft = await ctx.cases.createDraft(patient, {
        serviceTypeKey: 'text_consultation',
        question: 'لغو قبل از پرداخت',
      });
      await ctx.cases.cancel(draft.case_id, patient, {
        reason: 'دیگر نیازی نیست',
      });
      expect(
        ctx.harness
          .repository('ServiceCase')
          .find((row) => row.case_id === draft.case_id)?.status,
      ).toBe('cancelled');

      const second = await ctx.cases.createDraft(patient, {
        serviceTypeKey: 'text_consultation',
        question: 'پرونده مشکلدار',
      });
      await ctx.cases.submit(second.case_id, patient);
      const payment = await ctx.payments.initiate(
        second.case_id,
        patient,
        'pay-admin',
      );
      await ctx.payments.verify(second.case_id, patient, {
        paymentReference: payment.payment_reference,
      });
      await ctx.adminService.cancelCase(
        second.case_id,
        admin,
        'administrative safety review',
      );
      expect(
        ctx.harness
          .repository('ServiceCase')
          .find((row) => row.case_id === second.case_id)?.status,
      ).toBe('cancelled');
      expect(
        (
          ctx.auditLog.mock.calls as unknown as Array<[Record<string, unknown>]>
        ).some((call) => call[0].action === 'administrative_override'),
      ).toBe(true);
    } finally {
      await fs.rm(ctx.tempDir, { recursive: true, force: true });
    }
  });

  it('keeps Topic/Intent/ServiceType independent and snapshots them on the case', async () => {
    const ctx = await buildContext();
    try {
      const catalog = await ctx.cases.publicCatalog();
      expect(catalog.service_type.key).toBe('text_consultation');
      expect(catalog.topics.length).toBeGreaterThan(0);
      expect(catalog.intents.length).toBeGreaterThan(0);
      expect(catalog.pricing.amount_minor).toBe(250000);
      expect(catalog.safety.scope_notice_fa).toBe('متن تاییدشده تستی');
      const draft = await ctx.cases.createDraft(patient, {
        serviceTypeKey: 'text_consultation',
        topicId: ctx.fixture.topicId,
        intentId: ctx.fixture.intentId,
        question: 'سوال',
      });
      const snapshot = draft.catalog_snapshot as Record<string, unknown>;
      expect(snapshot.topic).toMatchObject({ key: 'general', version: 1 });
      expect(snapshot.intent).toMatchObject({ key: 'usage', version: 1 });
      // A NEW catalog version must not rewrite historical case snapshots.
      await ctx.catalogAdmin.upsertTopic(admin, {
        key: 'general',
        nameFa: 'عمومی (نسخه ۲)',
        active: true,
      });
      const after = ctx.harness
        .repository('ServiceCase')
        .find((row) => row.case_id === draft.case_id);
      expect(
        (after?.catalog_snapshot as Record<string, unknown>).topic,
      ).toMatchObject({ version: 1 });
    } finally {
      await fs.rm(ctx.tempDir, { recursive: true, force: true });
    }
  });
});
