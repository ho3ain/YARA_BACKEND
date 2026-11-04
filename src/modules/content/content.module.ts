import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from '../../entities/auth/user.entity';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { Connection } from '../connection/entities/connection.entity';
import { MedicalCondition } from '../../entities/medication/medical-condition.entity';
import { Medication } from '../../entities/medication/medication.entity';
import { MedicationAdherence } from '../../entities/medication/medication-adherence.entity';
import { MedicationIntakeLog } from '../../entities/medication/medication-intake-log.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { Symptom } from '../../entities/symptom/symptom.entity';
import { SymptomLog } from '../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../entities/symptom/symptomLogItem.entity';
import { RefillRequest } from '../../entities/medication/refill-request.entity';
import { MeasurementDefinition } from '../../entities/measurement/measurement-definition.entity';
import { AuditModule } from '../audit/audit.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import {
  ContentArticle,
  ContentArticleSource,
} from './entities/content-article.entity';
import {
  ContentArticleCondition,
  ContentArticleHealthGoal,
  ContentArticleMedication,
  ContentArticleSymptom,
  ContentArticleTag,
  ContentArticleTopic,
  ContentArticleTreatmentStage,
} from './entities/content-article-link.entity';
import {
  ContentAction,
  ContentActionSlot,
} from './entities/content-action.entity';
import { ContentAudienceRule } from './entities/content-audience-rule.entity';
import { ContentCampaign } from './entities/content-campaign.entity';
import { ContentSegment } from './entities/content-segment.entity';
import {
  ContentArticleJourney,
  ContentJourney,
  ContentJourneyEnrollment,
  ContentJourneyProgress,
  ContentJourneyStep,
} from './entities/content-journey.entity';
import { ContentProduct } from './entities/content-product.entity';
import { ContentInteraction } from './entities/content-interaction.entity';
import {
  ContentUserPreference,
  ContentUserSettings,
} from './entities/content-preference.entity';
import { ContentRankingConfig } from './entities/content-ranking-config.entity';
import {
  ContentHealthGoal,
  ContentTag,
  ContentTopic,
  ContentTreatmentStage,
} from './entities/content-taxonomy.entity';
import { ContentAdminController } from './controllers/content-admin.controller';
import { ContentCampaignAdminController } from './controllers/content-campaign-admin.controller';
import { ContentCampaignController } from './controllers/content-campaign.controller';
import { ContentController } from './controllers/content.controller';
import { ContentSegmentAdminController } from './controllers/content-segment-admin.controller';
import { ContentArticleService } from './services/content-article.service';
import { ContentAudienceEstimateService } from './services/content-audience-estimate.service';
import { ContentAudienceRuleService } from './services/content-audience-rule.service';
import { ContentAudienceSubjectService } from './services/content-audience-subject.service';
import { ContentCampaignService } from './services/content-campaign.service';
import { ContentCampaignReaderService } from './services/content-campaign-reader.service';
import { ContentSegmentService } from './services/content-segment.service';
import { ContentEligibilityService } from './services/content-eligibility.service';
import { ContentFeedService } from './services/content-feed.service';
import { ContentInteractionService } from './services/content-interaction.service';
import { ContentJourneyService } from './services/content-journey.service';
import { ContentPreferenceService } from './services/content-preference.service';
import { ContentProductService } from './services/content-product.service';
import { ContentPublicationScheduler } from './services/content-publication.scheduler';
import { ContentQualityGateService } from './services/content-quality-gate.service';
import { ContentRankingService } from './services/content-ranking.service';
import { ContentSlotService } from './services/content-slot.service';
import { ContentTaxonomyService } from './services/content-taxonomy.service';

/**
 * The content platform: articles with a real audience model, an in-article slot
 * system that can hold a product or any other follow-up, personalised ranking,
 * journeys and reader signals.
 *
 * It owns no user, no medication record and no stock. Everything clinical is read
 * through the entities the other modules already own — which is what makes the
 * targeting honest: a rule asks about `medication.medication_adherence`, not about
 * a copy this module could let go stale.
 *
 * `forFeature` rather than `autoLoadEntities` for the foreign entities: this module
 * needs to *read* patients, medications and adherence, not to redefine them.
 *
 * Three controllers, not one: the reader surface (`/content`), the editorial admin
 * surface (`/content/admin`) and the campaign + segment admin surfaces. A single
 * admin controller with sixty routes would be a file nobody reviews, and the
 * campaign and segment engines are separate capabilities that happen to share the
 * audience rules.
 */
@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([
      ContentTopic,
      ContentTag,
      ContentHealthGoal,
      ContentTreatmentStage,
      ContentArticle,
      ContentArticleSource,
      ContentArticleTopic,
      ContentArticleTag,
      ContentArticleCondition,
      ContentArticleMedication,
      ContentArticleSymptom,
      ContentArticleHealthGoal,
      ContentArticleTreatmentStage,
      ContentAudienceRule,
      ContentSegment,
      ContentCampaign,
      ContentAction,
      ContentActionSlot,
      ContentProduct,
      ContentJourney,
      ContentJourneyStep,
      ContentArticleJourney,
      ContentJourneyEnrollment,
      ContentJourneyProgress,
      ContentInteraction,
      ContentUserPreference,
      ContentUserSettings,
      ContentRankingConfig,
      // Read-only reuse: the reader's own rows, for eligibility and estimates.
      User,
      Patient,
      Connection,
      Medication,
      MedicalCondition,
      Symptom,
      PatientMedication,
      MedicationAdherence,
      MedicationPlan,
      MedicationIntakeLog,
      // The audience subject and the slot engine read these directly: an
      // @InjectRepository without a matching forFeature entry compiles, passes
      // every mocked unit test, and makes the whole application fail to boot.
      SymptomLog,
      SymptomLogItem,
      RefillRequest,
      MeasurementDefinition,
    ]),
    AuditModule,
    // ProfileCompletionService lives here, and the audience subject needs it to
    // answer PROFILE_COMPLETION without duplicating the scoring rules.
    UserProfileModule,
  ],
  controllers: [
    ContentController,
    ContentAdminController,
    ContentCampaignController,
    ContentCampaignAdminController,
    ContentSegmentAdminController,
  ],
  providers: [
    ContentArticleService,
    ContentAudienceSubjectService,
    ContentAudienceRuleService,
    ContentAudienceEstimateService,
    ContentEligibilityService,
    ContentQualityGateService,
    ContentSlotService,
    ContentProductService,
    ContentInteractionService,
    ContentPreferenceService,
    ContentRankingService,
    ContentJourneyService,
    ContentTaxonomyService,
    ContentFeedService,
    ContentPublicationScheduler,
    ContentSegmentService,
    ContentCampaignService,
    ContentCampaignReaderService,
  ],
  exports: [
    ContentArticleService,
    ContentAudienceRuleService,
    ContentAudienceEstimateService,
    ContentAudienceSubjectService,
    ContentSegmentService,
    ContentCampaignService,
    ContentCampaignReaderService,
    ContentFeedService,
    ContentEligibilityService,
    ContentInteractionService,
    ContentProductService,
    ContentSlotService,
    ContentTaxonomyService,
  ],
})
export class ContentModule {}
