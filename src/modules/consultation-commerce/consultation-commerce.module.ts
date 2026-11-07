import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { SecurityModule } from '../security/security.module';

import {
  PAYMENT_GATEWAY,
  UnconfiguredPaymentGateway,
} from '../service-case/services/payment-gateway.adapter';
import { CASE_COMPLETION_HOOK } from '../service-case/hooks/case-completion-hook';
import {
  CommercePolicy,
  CommercePolicyChange,
  UserWallet,
  WalletLedgerEntry,
  FreeTrialQuota,
  TrialConsumption,
  TrialAllocation,
  ProPlan,
  UserSubscription,
  QuotaConsumption,
  ConsultationOrder,
  ProviderWallet,
  ProviderEarning,
  SettlementRun,
  ConsultationRefund,
  MedicalFileGrant,
  OperationsIncident,
  IncidentAction,
  AdminActionLog,
} from './entities/commerce.entity';
import { ConsultationPatientController } from './controllers/patient.controller';
import { ConsultationAdminController } from './controllers/admin.controller';
import { ConsultationProviderController } from './controllers/provider.controller';
import { CommercePolicyService } from './services/policy.service';
import { WalletService } from './services/wallet.service';
import { FreeTrialService } from './services/trial.service';
import { SubscriptionService } from './services/subscription.service';
import { CheckoutService } from './services/checkout.service';
import { SettlementService } from './services/settlement.service';
import { RefundService } from './services/refund.service';
import { OperationsService } from './services/operations.service';
import { MedicalFileAccessService } from './services/medical-file.service';
import { EmergencyNoticeService } from './services/emergency-notice.service';
import { ConsultationCompletionService } from './services/completion.service';
import { SubscriptionGatewayService } from './services/subscription-gateway.service';
import { CommercePricingBridgeService } from './services/pricing-bridge.service';

const ENTITIES = [
  CommercePolicy,
  CommercePolicyChange,
  UserWallet,
  WalletLedgerEntry,
  FreeTrialQuota,
  TrialConsumption,
  TrialAllocation,
  ProPlan,
  UserSubscription,
  QuotaConsumption,
  ConsultationOrder,
  ProviderWallet,
  ProviderEarning,
  SettlementRun,
  ConsultationRefund,
  MedicalFileGrant,
  OperationsIncident,
  IncidentAction,
  AdminActionLog,
];

/**
 * @Global() so the optional CASE_COMPLETION_HOOK is visible to the existing
 * ServiceCaseModule without a circular import. No existing module is modified
 * except for the optional hook call in CaseWorkflowService.
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature(ENTITIES),
    AuthModule,
    AuditModule,
    SecurityModule,
  ],
  controllers: [
    ConsultationPatientController,
    ConsultationAdminController,
    ConsultationProviderController,
  ],
  providers: [
    { provide: PAYMENT_GATEWAY, useClass: UnconfiguredPaymentGateway },
    ...[
      CommercePolicyService,
      WalletService,
      FreeTrialService,
      SubscriptionService,
      CheckoutService,
      SettlementService,
      RefundService,
      OperationsService,
      MedicalFileAccessService,
      EmergencyNoticeService,
      ConsultationCompletionService,
      SubscriptionGatewayService,
      CommercePricingBridgeService,
    ],
    {
      provide: CASE_COMPLETION_HOOK,
      useExisting: ConsultationCompletionService,
    },
  ],
  exports: [
    CASE_COMPLETION_HOOK,
    CommercePolicyService,
    FreeTrialService,
    SubscriptionService,
    SubscriptionGatewayService,
    CommercePricingBridgeService,
    WalletService,
    MedicalFileAccessService,
    CheckoutService,
    SettlementService,
    RefundService,
    OperationsService,
    TypeOrmModule,
  ],
})
export class ConsultationCommerceModule {}
