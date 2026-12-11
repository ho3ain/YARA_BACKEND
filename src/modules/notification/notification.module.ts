import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';

// Controllers
import { NotificationController } from './controllers/notification.controller';
import { NotificationAdminController } from './controllers/notificationAdmin.controller';
import { NotificationPreferencesController } from './controllers/notificationPreferences.controller';

// Core Services
import { NotificationPreferencesService } from './services/notificationPreferences.service';
import { NotificationCreatorService } from './services/notificationCreator.service';
import { CareCircleLifecycleNotifier } from './services/care-circle-lifecycle-notifier.service';
import { NotificationChannelStatusService } from './services/notificationChannelStatus.service';
import { NotificationQueryService } from './services/notificationQuery.service';
import { NotificationStatusService } from './services/notificationStatus.service';
import { NotificationDispatcherService } from './services/notificationDispatcher.service';
import { NotificationCronService } from './services/notificationCron.service';
import { NotificationProducerService } from './services/notificationProducer.service';
import { NotificationAttemptLoggerService } from './services/notificationAttemptLogger.service';
import { NotificationRoutingService } from './services/notificationRouting.service';
import { NotificationFailureHandlerService } from './services/notificationFailureHandler.service';
import { NotificationOrchestratorService } from './services/notificationOrchestrator.service';
import { NotificationClaimService } from './services/notificationClaim.service';
import { NotificationAuthorizationService } from './services/notification-authorization.service';
import { PatientAccessModule } from '../userProfile/patient-access.module';
import { NotificationPreferenceReconciliationService } from './services/notificationPreferenceReconciliation.service';

// Providers (Channels)
import { EmailProviderService } from './providers/emailProvider.service';
import { PushProviderService } from './providers/pushProvider.service';
import { SmsProviderService } from './providers/smsProvider.service';
import { AiVoiceCallProvider } from './providers/aiVoiceCallProvider.service';
import { AiVoiceCallService } from './services/aiVoiceCall.service';

// Enterprise Infrastructure
import { NotificationDedupService } from './services/notificationDedup.service';
import { NotificationRateLimiterService } from './services/notificationRateLimiter.service';
import { NotificationMetricsService } from './services/notificationMetrics.service';

// Worker
import { NotificationWorker } from './workers/notification.worker';

// Entities
import { Notification } from '../../entities/notification/notification.entity';
import { NotificationTemplate } from '../../entities/notification/notification-template.entity';
import { NotificationPreferences } from '../../entities/notification/notification-preferences.entity';
import { NotificationAttempt } from '../../entities/notification/notification-attempt.entity';
import { AiVoiceCallLog } from '../../entities/notification/ai-voice-call-log.entity';
import { User } from '../../entities/auth/user.entity';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { Reminder } from '../../entities/reminder/reminder.entity';
import { ReminderOccurrence } from '../../entities/reminder/reminder-occurrence.entity';

// Legacy preference model (NOT-002 reconciliation only)
import { UserProfileNotificationPreferences as LegacyUserProfilePreferences } from '../../entities/user-profiles/notification-preferences.entity';
import { UserDevice } from '../../entities/auth/user-device.entity';

// Queue
import { NOTIFICATION_QUEUE } from './queues/notification.queue';

@Module({
  imports: [
    PatientAccessModule,
    BullModule.registerQueue({
      name: NOTIFICATION_QUEUE,
    }),

    TypeOrmModule.forFeature([
      Notification,
      NotificationTemplate,
      NotificationPreferences,
      NotificationAttempt,
      AiVoiceCallLog,
      User,
      Patient,
      MedicationPlan,
      PatientMedication,
      Reminder,
      ReminderOccurrence,
      LegacyUserProfilePreferences,
      UserDevice,
    ]),
  ],

  controllers: [
    NotificationController,
    NotificationAdminController,
    NotificationPreferencesController,
  ],

  providers: [
    // Core
    NotificationAuthorizationService,
    NotificationPreferencesService,
    NotificationCreatorService,
    CareCircleLifecycleNotifier,
    NotificationChannelStatusService,
    NotificationQueryService,
    NotificationStatusService,
    NotificationDispatcherService,
    NotificationCronService,
    NotificationProducerService,
    NotificationAttemptLoggerService,
    NotificationRoutingService,
    NotificationFailureHandlerService,
    NotificationOrchestratorService,
    NotificationClaimService,
    NotificationPreferenceReconciliationService,

    // Enterprise Layer
    NotificationDedupService,
    NotificationRateLimiterService,
    NotificationMetricsService,

    // Providers
    EmailProviderService,
    PushProviderService,
    SmsProviderService,
    AiVoiceCallProvider,
    AiVoiceCallService,

    // Worker
    NotificationWorker,
  ],

  exports: [
    NotificationCreatorService,
    CareCircleLifecycleNotifier,
    NotificationChannelStatusService,
    NotificationDispatcherService,
    NotificationAuthorizationService,
    NotificationPreferencesService,
    NotificationProducerService,
    NotificationRoutingService,
    NotificationFailureHandlerService,
    NotificationOrchestratorService,
    NotificationClaimService,
    NotificationPreferenceReconciliationService,
    NotificationStatusService,
    AiVoiceCallService,
    AiVoiceCallProvider,
  ],
})
export class NotificationModule {}
