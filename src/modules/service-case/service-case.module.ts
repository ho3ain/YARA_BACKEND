import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { SecurityModule } from '../security/security.module';
import { NotificationModule } from '../notification/notification.module';

import {
  CaseFormSchema,
  PricingConfig,
  ServiceIntent,
  ServicePolicy,
  ServiceTopic,
  ServiceTypeConfig,
  SlaPolicy,
  InterventionEntity,
  ServiceInterventionEntity,
  ServiceDeliveryModeEntity,
  ServiceTopicLinkageEntity,
} from './entities/service-catalog.entity';
import {
  CaseAnswer,
  CaseAttachment,
  CaseConsent,
  CaseFeedback,
  CaseReferral,
  CaseTimelineEntry,
  ServiceCase,
  WorkflowTransition,
} from './entities/service-case.entity';
import { CaseConversation, CaseMessage } from './entities/conversation.entity';
import {
  CaseOutboxEvent,
  CasePayment,
  CaseRefund,
} from './entities/financial.entity';
import {
  CapabilityDenial,
  AttachmentScanEvent,
  AttachmentScanJob,
  CaseConsentEvent,
  FinancialEvent,
  FinancialReconciliationRun,
  GatewayCallback,
  OperationalMetricCounter,
  OutboxDeliveryAttempt,
} from './entities/hardening.entity';

import { ServiceCatalogController } from './controllers/service-catalog.controller';
import { ServiceCasesController } from './controllers/service-cases.controller';
import { PharmacistOpsController } from './controllers/ops.controller';
import { ServiceEcosystemAdminController } from './controllers/ecosystem-admin.controller';
import {
  HealthRecordBoundaryController,
  SubscriptionBoundaryController,
  UnsupportedCapabilityController,
  UnsupportedServiceTypeController,
} from './controllers/scope-boundary.controller';

import { CaseAccessPolicyService } from './services/access-policy.service';
import { CaseWorkflowService } from './services/workflow.service';
import { CaseOutboxService } from './services/outbox.service';
import { ServiceCatalogService } from './services/pricing.service';
import { CaseSlaService } from './services/sla.service';
import { FileSignatureService } from './services/file-signature.service';
import { CaseAttachmentService } from './services/attachment.service';
import { CaseConversationService } from './services/conversation.service';
import { ServiceCaseService } from './services/case.service';
import { CatalogAdminService } from './services/catalog-admin.service';
import { EcosystemAdminService } from './services/ecosystem-admin.service';
import { CasePaymentService } from './services/payment.service';
import {
  PAYMENT_GATEWAY,
  UnconfiguredPaymentGateway,
} from './services/payment-gateway.adapter';
import {
  MALWARE_SCANNER,
  MalwareScannerContractService,
  UnconfiguredMalwareScanner,
} from './services/malware-scanner.adapter';
import { PolicyRegistryService } from './services/policy-registry.service';
import { OperationalMetricsService } from './services/operational-metrics.service';
import { FinancialLedgerService } from './services/financial-ledger.service';
import { FinancialStateMachineService } from './services/financial-state-machine.service';
import { AttachmentScanService } from './services/attachment-scan.service';
import { StructuredLogService } from './services/structured-log.service';
import {
  CapabilityGuardService,
  HealthRecordBoundaryService,
} from './services/capability-guard.service';
import { AttachmentCryptoService } from './services/attachment-crypto.service';
import { PaymentGatewayReadinessService } from './services/payment-gateway-readiness.service';
import { ConsentBoundaryService } from './services/consent-boundary.service';
import { ApprovalGuardService } from './services/approval-guard.service';
import { NotificationTemplateResolverService } from './services/notification-template-resolver.service';
import { OperationalReadinessService } from './services/operational-readiness.service';
import { CaseConsentGuard } from './guards/case-consent.guard';

const ENTITIES = [
  ServiceTypeConfig,
  ServiceTopic,
  ServiceIntent,
  CaseFormSchema,
  PricingConfig,
  SlaPolicy,
  ServicePolicy,
  InterventionEntity,
  ServiceInterventionEntity,
  ServiceDeliveryModeEntity,
  ServiceTopicLinkageEntity,
  ServiceCase,
  CaseAnswer,
  WorkflowTransition,
  CaseTimelineEntry,
  CaseAttachment,
  CaseConsent,
  CaseReferral,
  CaseFeedback,
  CaseConversation,
  CaseMessage,
  CasePayment,
  CaseRefund,
  CaseOutboxEvent,
  FinancialEvent,
  GatewayCallback,
  FinancialReconciliationRun,
  AttachmentScanEvent,
  AttachmentScanJob,
  CapabilityDenial,
  CaseConsentEvent,
  OutboxDeliveryAttempt,
  OperationalMetricCounter,
];

/**
 * Shared Service & Case Management Core.
 */
@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature(ENTITIES),
    AuthModule,
    AuditModule,
    SecurityModule,
    NotificationModule,
  ],
  controllers: [
    ServiceCatalogController,
    ServiceCasesController,
    PharmacistOpsController,
    HealthRecordBoundaryController,
    UnsupportedCapabilityController,
    SubscriptionBoundaryController,
    UnsupportedServiceTypeController,
    ServiceEcosystemAdminController,
  ],
  providers: [
    { provide: PAYMENT_GATEWAY, useClass: UnconfiguredPaymentGateway },
    { provide: MALWARE_SCANNER, useClass: UnconfiguredMalwareScanner },
    StructuredLogService,
    CapabilityGuardService,
    HealthRecordBoundaryService,
    AttachmentCryptoService,
    MalwareScannerContractService,
    PaymentGatewayReadinessService,
    ConsentBoundaryService,
    ApprovalGuardService,
    NotificationTemplateResolverService,
    OperationalReadinessService,
    CaseConsentGuard,
    PolicyRegistryService,
    OperationalMetricsService,
    FinancialLedgerService,
    FinancialStateMachineService,
    AttachmentScanService,
    CaseAccessPolicyService,
    CaseOutboxService,
    CaseWorkflowService,
    ServiceCatalogService,
    CaseSlaService,
    FileSignatureService,
    CaseAttachmentService,
    CaseConversationService,
    CasePaymentService,
    CatalogAdminService,
    EcosystemAdminService,
    ServiceCaseService,
  ],
  exports: [
    TypeOrmModule,
    CaseConsentGuard,
    CaseAccessPolicyService,
    CaseOutboxService,
    CaseWorkflowService,
    ServiceCatalogService,
    CaseSlaService,
    FileSignatureService,
    CaseAttachmentService,
    CaseConversationService,
    CasePaymentService,
    CatalogAdminService,
    EcosystemAdminService,
    ServiceCaseService,
    PolicyRegistryService,
    OperationalMetricsService,
    FinancialLedgerService,
    FinancialStateMachineService,
    AttachmentScanService,
    StructuredLogService,
    CapabilityGuardService,
    HealthRecordBoundaryService,
    AttachmentCryptoService,
    MalwareScannerContractService,
    PaymentGatewayReadinessService,
    ConsentBoundaryService,
    ApprovalGuardService,
    NotificationTemplateResolverService,
    OperationalReadinessService,
    PAYMENT_GATEWAY,
    MALWARE_SCANNER,
  ],
})
export class ServiceCaseModule {}
