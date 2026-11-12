import { randomUUID } from 'crypto';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import type { AuditService } from '../../audit/services/audit.service';
import type { EncryptionService } from '../../security/services/encryption.service';
import type { RlsContextService } from '../../security/services/rls-context.service';
import type { PharmacistAdminService } from '../../pharmacist-services/services/pharmacist-admin.service';
import type { PharmacistAssignmentService } from '../../pharmacist-services/services/assignment.service';
import type { PharmacistCaseService } from '../../pharmacist-services/services/pharmacist-case.service';
import type { PharmacistEligibilityService } from '../../pharmacist-services/services/eligibility.service';
import type { ServiceCatalogService } from '../services/pricing.service';
import type { CatalogAdminService } from '../services/catalog-admin.service';
import type { CaseWorkflowService } from '../services/workflow.service';
import type { CaseOutboxService } from '../services/outbox.service';
import type { CaseConversationService } from '../services/conversation.service';
import type { CaseAttachmentService } from '../services/attachment.service';
import type { CasePaymentService } from '../services/payment.service';
import type { ServiceCaseService } from '../services/case.service';
import type { CaseAccessPolicyService } from '../services/access-policy.service';
import type { FileSignatureService } from '../services/file-signature.service';
import type {
  GatewayCallbackInput,
  GatewayCallbackVerificationResult,
  GatewayInitiationInput,
  GatewayInitiationResult,
  GatewayRefundResult,
  GatewayVerificationInput,
  GatewayVerificationResult,
  PaymentGatewayAdapter,
} from '../services/payment-gateway.adapter';
import type { createInMemoryHarness } from './in-memory-data-source';
import type { AttachmentScanService } from '../services/attachment-scan.service';
import type {
  MalwareScanResult,
  MalwareScannerAdapter,
} from '../services/malware-scanner.adapter';

/** TEST-ONLY scanner double; never registered in the production module. */
export class CleanTestScanner implements MalwareScannerAdapter {
  readonly name = 'clean-test-scanner';
  async scan(): Promise<MalwareScanResult> {
    await Promise.resolve();
    return {
      status: 'clean',
      resultCode: 'TEST_CLEAN',
      digest: 'a'.repeat(64),
    };
  }
}

/**
 * TEST-ONLY gateway double. The production provider is selected by a real
 * adapter + credentials; `UnconfiguredPaymentGateway` is the fail-closed
 * default. Nothing here is registered in the application module.
 */
export class TestGateway implements PaymentGatewayAdapter {
  readonly name = 'test-gateway';
  async initiate(
    input: GatewayInitiationInput,
  ): Promise<GatewayInitiationResult> {
    await Promise.resolve();
    return { authority: `AUTH-${input.paymentReference}`, checkoutUrl: null };
  }
  async verify(
    input: GatewayVerificationInput,
  ): Promise<GatewayVerificationResult> {
    await Promise.resolve();
    return {
      status: 'verified',
      transactionReference: 'TXN-TEST-1',
      verifiedAmountMinor: input.expectedAmountMinor,
      verifiedCurrency: input.expectedCurrency,
      errorCode: null,
    };
  }
  async verifyCallback(
    _input: GatewayCallbackInput,
  ): Promise<GatewayCallbackVerificationResult> {
    await Promise.resolve();
    void _input;
    return { valid: true, errorCode: null };
  }

  async refund(): Promise<GatewayRefundResult> {
    await Promise.resolve();
    return {
      status: 'succeeded',
      transactionReference: 'REFUND-TEST-1',
      errorCode: null,
    };
  }
}

/** Explicit test fixture values. These are NOT product/legal policy decisions. */
export class CatalogueFixture {
  topicId = '';
  intentId = '';

  constructor(
    private readonly harness: ReturnType<typeof createInMemoryHarness>,
    private readonly catalogAdmin: CatalogAdminService,
    private readonly admin: AuthenticatedUser,
  ) {}

  async seed(tempDir: string): Promise<string> {
    const serviceTypeId = randomUUID();
    this.harness.add('ServiceTypeConfig', {
      service_type_id: serviceTypeId,
      domain: 'pharmacist_services',
      key: 'text_consultation',
      name_fa: 'مشاوره متنی داروساز',
      version: 1,
      active: true,
      form_schema_id: null,
    });
    const topic = await this.catalogAdmin.upsertTopic(this.admin, {
      key: 'general',
      nameFa: 'داروهای عمومی',
      sortOrder: 1,
      active: true,
    });
    const intent = await this.catalogAdmin.upsertIntent(this.admin, {
      key: 'usage',
      nameFa: 'نحوه مصرف',
      sortOrder: 1,
      active: true,
    });
    this.topicId = topic.topic_id;
    this.intentId = intent.intent_id;

    await this.catalogAdmin.upsertPricing(this.admin, {
      serviceTypeId,
      amountMinor: 250000,
      currency: 'IRR',
      commissionBps: 1200,
      active: true,
    });
    await this.catalogAdmin.upsertSla(this.admin, {
      serviceTypeId,
      priority: 'standard',
      acceptanceDueMinutes: 30,
      firstResponseDueMinutes: 60,
      finalAnswerDueMinutes: 180,
      patientReplyDueMinutes: 45,
      warningMinutes: 10,
      active: true,
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'safety',
      active: true,
      config: {
        policy_version: 'test-v1',
        emergency_topic_keys: ['emergency_topic'],
        allowed_referral_domains: ['medical_services'],
        notice_templates: {
          scope_notice_fa: 'متن تاییدشده تستی',
          emergency_notice_fa: 'متن ایمنی تاییدشده تستی',
          consultation_notice_fa: 'متن مشاوره تاییدشده تستی',
        },
      },
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'files',
      active: true,
      config: {
        storage_dir: tempDir,
        max_bytes: 100000,
        max_files_per_case: 10,
        allowed_mime_types: [
          'image/png',
          'image/jpeg',
          'image/webp',
          'application/pdf',
        ],
        signed_url_ttl_seconds: 60,
      },
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'assignment',
      active: true,
      config: {
        timezone: 'Asia/Tehran',
        offer_ttl_minutes: 30,
        topic_match_weight: 5,
        intent_match_weight: 3,
        load_balance_weight: 2,
        availability_weight: 1,
        priority_weights: { standard: 1, priority: 3, guaranteed: 5 },
      },
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'follow_up',
      active: true,
      config: { max_followups: 2 },
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'consent',
      active: true,
      config: {
        max_ttl_minutes: 60,
        policy_version: 'test-v1',
        approved_purposes: {
          case_messaging: {
            text_version: 'test-consent-v1',
            scopes: ['case_messaging'],
            requires_explicit_grant: true,
          },
        },
        clinical_operation_scopes: { messages: 'case_messaging' },
        approved_scopes: ['case_messaging'],
      },
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'notifications',
      active: true,
      config: {
        template_version: 'test-notifications-v1',
        outbox_max_attempts: 3,
        templates: {
          'case.submitted': { subject: 'تست', body: 'تست' },
          'payment.verified': { subject: 'تست', body: 'تست' },
        },
      },
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'refund',
      active: true,
      config: {
        policy_version: 'test-refund-v1',
        allowed_reasons: [
          'duplicate charge',
          'provider unavailable',
          'too much',
          'administrative safety review',
        ],
        partial_refund_enabled: true,
        automatic_refunds_enabled: false,
        refund_approval_permission: 'service_case.finance.manage',
      },
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'scanner',
      active: true,
      config: {
        policy_version: 'test-scanner-v1',
        max_attempts: 3,
        lease_seconds: 60,
        fail_closed: true,
      },
    });
    await this.catalogAdmin.upsertPolicy(this.admin, {
      key: 'payment_reconciliation',
      active: true,
      config: {
        policy_version: 'test-reconciliation-v1',
        interval_minutes: 5,
        max_attempts: 3,
        stale_after_minutes: 30,
      },
    });
    return serviceTypeId;
  }
}

export interface SprintContext {
  harness: ReturnType<typeof createInMemoryHarness>;
  tempDir: string;
  audit: AuditService;
  outbox: CaseOutboxService;
  auditLog: jest.Mock;
  outboxEnqueue: jest.Mock;
  rls: RlsContextService;
  encryption: EncryptionService;
  signatures: FileSignatureService;
  access: CaseAccessPolicyService;
  catalog: ServiceCatalogService;
  workflow: CaseWorkflowService;
  conversation: CaseConversationService;
  catalogAdmin: CatalogAdminService;
  cases: ServiceCaseService;
  gateway: TestGateway;
  payments: CasePaymentService;
  attachments: CaseAttachmentService;
  scanService: AttachmentScanService;
  scanner: CleanTestScanner;
  eligibility: PharmacistEligibilityService;
  assignment: PharmacistAssignmentService;
  adminService: PharmacistAdminService;
  workspace: PharmacistCaseService;
  fixture: CatalogueFixture;
  serviceTypeId: string;
}
