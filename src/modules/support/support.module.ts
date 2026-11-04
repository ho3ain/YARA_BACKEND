import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationModule } from '../notification/notification.module';
import { ChatConversation } from '../../entities/communication/chat-conversation.entity';
import { ChatMessage } from '../../entities/communication/chat-message.entity';
import { ConversationParticipant } from '../../entities/communication/conversation-participant.entity';
import {
  SupportCategory,
  SupportTicketEvent,
} from '../../entities/communication/support-taxonomy.entity';
import { NotificationTemplate } from '../../entities/notification/notification-template.entity';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { MedicationAdherence } from '../../entities/medication/medication-adherence.entity';
import { OrganizationMember } from '../../entities/organization/organization-member.entity';
import { Organization } from '../../entities/organization/organization.entity';
import { User } from '../../entities/auth/user.entity';

import { SupportTicketsController } from './controllers/support-tickets.controller';
import { SupportCategoriesController } from './controllers/support-categories.controller';
import { SupportTaxonomyService } from './services/support-taxonomy.service';
import { SupportAdminController } from './controllers/support-admin.controller';
import { SupportCategoryAdminService } from './services/support-category-admin.service';
import { SupportAccessPolicyService } from './services/support-access-policy.service';
import { SupportTicketsService } from './services/support-tickets.service';
import { SupportLifecycleController } from './controllers/support-lifecycle.controller';
import { SupportLifecycleService } from './services/support-lifecycle.service';
import { TicketStateMachineService } from './services/ticket-state-machine.service';
import { SupportTicketQueriesService } from './services/support-ticket-queries.service';
import { SupportTicketMutationsService } from './services/support-ticket-mutations.service';
import { SupportNotificationService } from './services/support-notification.service';
import { DoctorConversationPolicy } from '../doctor/services/doctorConversationPolicy.service';
import { Connection } from '../connection/entities/connection.entity';
import { SupportCustomerContextService } from './services/support-customer-context.service';
import { SupportTicketMessagesService } from './services/support-ticket-messages.service';

/**
 * OPS-041 — the Support domain module. Reuses the platform authorization
 * (AuthModule guards + live PermissionsService), the global AuditService and
 * the communication-schema entities. NO parallel authorization/audit/notification
 * systems live here.
 */
@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([
      ChatConversation,
      ChatMessage,
      ConversationParticipant,
      SupportCategory,
      SupportTicketEvent,
      NotificationTemplate,
      Patient,
      PatientMedication,
      MedicationPlan,
      MedicationAdherence,
      OrganizationMember,
      Organization,
      User,
      Connection,
    ]),
    AuthModule,
    AuditModule,
    NotificationModule,
  ],
  controllers: [
    SupportTicketsController,
    SupportLifecycleController,
    SupportCategoriesController,
    SupportAdminController,
  ],
  providers: [
    DoctorConversationPolicy,
    SupportAccessPolicyService,
    SupportTicketsService,
    SupportLifecycleService,
    TicketStateMachineService,
    SupportTicketQueriesService,
    SupportTicketMutationsService,
    SupportNotificationService,
    SupportCustomerContextService,
    SupportTicketMessagesService,
    SupportTaxonomyService,
    SupportCategoryAdminService,
  ],
  exports: [
    SupportAccessPolicyService,
    SupportTicketsService,
    SupportLifecycleService,
    TicketStateMachineService,
    SupportTicketQueriesService,
    SupportTicketMutationsService,
    SupportNotificationService,
    SupportCustomerContextService,
    SupportTicketMessagesService,
    SupportTaxonomyService,
    SupportCategoryAdminService,
  ],
})
export class SupportModule {}
