import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { ChatConversation } from '../../entities/communication/chat-conversation.entity';
import { ChatMessage } from '../../entities/communication/chat-message.entity';
import { ConversationParticipant } from '../../entities/communication/conversation-participant.entity';
import {
  SupportCategory,
  SupportTicketEvent,
} from '../../entities/communication/support-taxonomy.entity';
import { OrganizationMember } from '../../entities/organization/organization-member.entity';
import { Organization } from '../../entities/organization/organization.entity';
import { User } from '../../entities/auth/user.entity';

import { SupportTicketsController } from './controllers/support-tickets.controller';
import { SupportAccessPolicyService } from './services/support-access-policy.service';
import { SupportTicketsService } from './services/support-tickets.service';

/**
 * OPS-041 — the Support domain module. Reuses the platform authorization
 * (AuthModule guards + live PermissionsService), the global AuditService and
 * the communication-schema entities. NO parallel authorization/audit/notification
 * systems live here.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ChatConversation,
      ChatMessage,
      ConversationParticipant,
      SupportCategory,
      SupportTicketEvent,
      OrganizationMember,
      Organization,
      User,
    ]),
    AuthModule,
    AuditModule,
  ],
  controllers: [SupportTicketsController],
  providers: [SupportAccessPolicyService, SupportTicketsService],
  exports: [SupportAccessPolicyService, SupportTicketsService],
})
export class SupportModule {}
