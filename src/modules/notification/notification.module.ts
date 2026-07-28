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
import { NotificationQueryService } from './services/notificationQuery.service';
import { NotificationStatusService } from './services/notificationStatus.service';
import { NotificationDispatcherService } from './services/notificationDispatcher.service';
import { NotificationCronService } from './services/notificationCron.service';
import { NotificationProducerService } from './services/notificationProducer.service';
import { NotificationAttemptLoggerService } from './services/notificationAttemptLogger.service';
import { NotificationRoutingService } from './services/notificationRouting.service';
import { NotificationFailureHandlerService } from './services/notificationFailureHandler.service';
import { NotificationOrchestratorService } from './services/notificationOrchestrator.service';

// Providers (Channels)
import { EmailProviderService } from './providers/emailProvider.service';
import { PushProviderService } from './providers/pushProvider.service';
import { SmsProviderService } from './providers/smsProvider.service'; // ✅ اضافه شد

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
import { User } from '../../entities/auth/user.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';

// Queue
import { NOTIFICATION_QUEUE } from './queues/notification.queue';

@Module({
  imports: [
    BullModule.registerQueue({
      name: NOTIFICATION_QUEUE,
    }),

    TypeOrmModule.forFeature([
      Notification,
      NotificationTemplate,
      NotificationPreferences,
      NotificationAttempt,
      User,
      MedicationPlan,
      PatientMedication,
    ]),
  ],

  controllers: [
    NotificationController,
    NotificationAdminController,
    NotificationPreferencesController,
  ],

  providers: [
    // Core
    NotificationPreferencesService,
    NotificationCreatorService,
    NotificationQueryService,
    NotificationStatusService,
    NotificationDispatcherService,
    NotificationCronService,
    NotificationProducerService,
    NotificationAttemptLoggerService,
    NotificationRoutingService,
    NotificationFailureHandlerService,
    NotificationOrchestratorService,

    // Enterprise Layer
    NotificationDedupService,
    NotificationRateLimiterService,
    NotificationMetricsService,

    // Providers
    EmailProviderService,
    PushProviderService,
    SmsProviderService, // ✅ حتماً باید اینجا باشد تا Dispatcher بتواند از آن استفاده کند

    // Worker
    NotificationWorker,
  ],

  exports: [
    NotificationCreatorService,
    NotificationDispatcherService,
    NotificationPreferencesService,
    NotificationProducerService,
    NotificationRoutingService,
    NotificationFailureHandlerService,
    NotificationOrchestratorService,
  ],
})
export class NotificationModule {}
