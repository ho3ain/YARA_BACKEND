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
  COMMUNITY_FEED_ENTITIES,
} from './entities';
import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';

import { CommunityController } from './community.controller';
import { CommunityAdminController } from './community-admin.controller';
import { CommunityFeedController } from './community-feed.controller';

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
import { SeoAnalysisService } from './services/seo-analysis.service';
import { ReadabilityService } from './services/readability.service';
import { MedicalContentAssistantService } from './services/medical-content-assistant.service';
import { CommunityReferencesService } from './services/community-references.service';
import { CommunitySeoService } from './services/community-seo.service';
import { CommunityKnowledgeGraphService } from './services/community-knowledge-graph.service';
import { CommunityAnalyticsService } from './services/community-analytics.service';
import { CommunitySitemapService } from './services/community-sitemap.service';
import { CommunityHashtagsService } from './services/community-hashtags.service';
import { CommunityPublishersService } from './services/community-publishers.service';
import { CommunityPreferencesService } from './services/community-preferences.service';
import { CommunityRankingService } from './services/community-ranking.service';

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
      ...COMMUNITY_FEED_ENTITIES,
      MedicalAuditLog,
    ]),
    AuthModule,
    AuditModule,
    SecurityModule,
    ServiceCaseModule,
  ],
  controllers: [
    CommunityController,
    CommunityAdminController,
    CommunityFeedController,
  ],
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
    SeoAnalysisService,
    ReadabilityService,
    MedicalContentAssistantService,
    CommunityReferencesService,
    CommunitySeoService,
    CommunityKnowledgeGraphService,
    CommunityAnalyticsService,
    CommunitySitemapService,
    CommunityHashtagsService,
    CommunityPublishersService,
    CommunityPreferencesService,
    CommunityRankingService,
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
    SeoAnalysisService,
    ReadabilityService,
    MedicalContentAssistantService,
    CommunityReferencesService,
    CommunitySeoService,
    CommunityKnowledgeGraphService,
    CommunityAnalyticsService,
    CommunitySitemapService,
    CommunityHashtagsService,
    CommunityPublishersService,
    CommunityPreferencesService,
    CommunityRankingService,
  ],
})
export class CommunityModule {}
