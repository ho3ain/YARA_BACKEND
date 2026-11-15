import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { SecurityModule } from '../security/security.module';
import { ServiceCaseModule } from '../service-case/service-case.module';

import {
  CommunityEntity,
  CommunityMembershipEntity,
  CommunityPostEntity,
  CommunityPostRevisionEntity,
  CommunityCommentEntity,
  CommunityReportEntity,
  CommunityModerationActionEntity,
  CommunityModerationAppealEntity,
  CommunityInvitationEntity,
  ProviderFollowEntity,
  CommunityNotificationPreferenceEntity,
} from './entities';
import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';

import { CommunityController } from './community.controller';
import { CommunityAdminController } from './community-admin.controller';

import { CommunityService } from './services/community.service';
import { CommunityMembershipService } from './services/community-membership.service';
import { ProviderFollowService } from './services/provider-follow.service';
import { CommunityPostService } from './services/community-post.service';
import { CommunityCommentService } from './services/community-comment.service';
import { CommunityReportService } from './services/community-report.service';
import { CommunityModerationService } from './services/community-moderation.service';
import { CommunityNotificationService } from './services/community-notification.service';
import { CommunityEventsService } from './services/community-events.service';
import { CommunityAuditService } from './services/community-audit.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CommunityEntity,
      CommunityMembershipEntity,
      CommunityPostEntity,
      CommunityPostRevisionEntity,
      CommunityCommentEntity,
      CommunityReportEntity,
      CommunityModerationActionEntity,
      CommunityModerationAppealEntity,
      CommunityInvitationEntity,
      ProviderFollowEntity,
      CommunityNotificationPreferenceEntity,
      MedicalAuditLog,
    ]),
    AuthModule,
    AuditModule,
    SecurityModule,
    ServiceCaseModule,
  ],
  controllers: [CommunityController, CommunityAdminController],
  providers: [
    CommunityService,
    CommunityMembershipService,
    ProviderFollowService,
    CommunityPostService,
    CommunityCommentService,
    CommunityReportService,
    CommunityModerationService,
    CommunityNotificationService,
    CommunityEventsService,
    CommunityAuditService,
  ],
  exports: [
    CommunityService,
    CommunityMembershipService,
    ProviderFollowService,
    CommunityPostService,
    CommunityCommentService,
    CommunityReportService,
    CommunityModerationService,
    CommunityNotificationService,
    CommunityEventsService,
    CommunityAuditService,
  ],
})
export class CommunityModule {}
