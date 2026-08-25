"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const bullmq_1 = require("@nestjs/bullmq");
// Controllers
const notification_controller_1 = require("./controllers/notification.controller");
const notificationAdmin_controller_1 = require("./controllers/notificationAdmin.controller");
const notificationPreferences_controller_1 = require("./controllers/notificationPreferences.controller");
// Core Services
const notificationPreferences_service_1 = require("./services/notificationPreferences.service");
const notificationCreator_service_1 = require("./services/notificationCreator.service");
const notificationQuery_service_1 = require("./services/notificationQuery.service");
const notificationStatus_service_1 = require("./services/notificationStatus.service");
const notificationDispatcher_service_1 = require("./services/notificationDispatcher.service");
const notificationCron_service_1 = require("./services/notificationCron.service");
const notificationProducer_service_1 = require("./services/notificationProducer.service");
const notificationAttemptLogger_service_1 = require("./services/notificationAttemptLogger.service");
const notificationRouting_service_1 = require("./services/notificationRouting.service");
const notificationFailureHandler_service_1 = require("./services/notificationFailureHandler.service");
const notificationOrchestrator_service_1 = require("./services/notificationOrchestrator.service");
const notificationClaim_service_1 = require("./services/notificationClaim.service");
const notificationPreferenceReconciliation_service_1 = require("./services/notificationPreferenceReconciliation.service");
// Providers (Channels)
const emailProvider_service_1 = require("./providers/emailProvider.service");
const pushProvider_service_1 = require("./providers/pushProvider.service");
const smsProvider_service_1 = require("./providers/smsProvider.service");
// Enterprise Infrastructure
const notificationDedup_service_1 = require("./services/notificationDedup.service");
const notificationRateLimiter_service_1 = require("./services/notificationRateLimiter.service");
const notificationMetrics_service_1 = require("./services/notificationMetrics.service");
// Worker
const notification_worker_1 = require("./workers/notification.worker");
// Entities
const notification_entity_1 = require("../../entities/notification/notification.entity");
const notification_template_entity_1 = require("../../entities/notification/notification-template.entity");
const notification_preferences_entity_1 = require("../../entities/notification/notification-preferences.entity");
const notification_attempt_entity_1 = require("../../entities/notification/notification-attempt.entity");
const user_entity_1 = require("../../entities/auth/user.entity");
const patient_entity_1 = require("../../entities/user-profiles/patient.entity");
const medication_plan_entity_1 = require("../../entities/medication/medication-plan.entity");
const patient_medication_entity_1 = require("../../entities/medication/patient-medication.entity");
const reminder_entity_1 = require("../../entities/reminder/reminder.entity");
const reminder_occurrence_entity_1 = require("../../entities/reminder/reminder-occurrence.entity");
// Legacy preference model (NOT-002 reconciliation only)
const notification_preferences_entity_2 = require("../../entities/user-profiles/notification-preferences.entity");
// Queue
const notification_queue_1 = require("./queues/notification.queue");
let NotificationModule = class NotificationModule {
};
exports.NotificationModule = NotificationModule;
exports.NotificationModule = NotificationModule = __decorate([
    (0, common_1.Module)({
        imports: [
            bullmq_1.BullModule.registerQueue({
                name: notification_queue_1.NOTIFICATION_QUEUE,
            }),
            typeorm_1.TypeOrmModule.forFeature([
                notification_entity_1.Notification,
                notification_template_entity_1.NotificationTemplate,
                notification_preferences_entity_1.NotificationPreferences,
                notification_attempt_entity_1.NotificationAttempt,
                user_entity_1.User,
                patient_entity_1.Patient,
                medication_plan_entity_1.MedicationPlan,
                patient_medication_entity_1.PatientMedication,
                reminder_entity_1.Reminder,
                reminder_occurrence_entity_1.ReminderOccurrence,
                notification_preferences_entity_2.NotificationPreferences,
            ]),
        ],
        controllers: [
            notification_controller_1.NotificationController,
            notificationAdmin_controller_1.NotificationAdminController,
            notificationPreferences_controller_1.NotificationPreferencesController,
        ],
        providers: [
            // Core
            notificationPreferences_service_1.NotificationPreferencesService,
            notificationCreator_service_1.NotificationCreatorService,
            notificationQuery_service_1.NotificationQueryService,
            notificationStatus_service_1.NotificationStatusService,
            notificationDispatcher_service_1.NotificationDispatcherService,
            notificationCron_service_1.NotificationCronService,
            notificationProducer_service_1.NotificationProducerService,
            notificationAttemptLogger_service_1.NotificationAttemptLoggerService,
            notificationRouting_service_1.NotificationRoutingService,
            notificationFailureHandler_service_1.NotificationFailureHandlerService,
            notificationOrchestrator_service_1.NotificationOrchestratorService,
            notificationClaim_service_1.NotificationClaimService,
            notificationPreferenceReconciliation_service_1.NotificationPreferenceReconciliationService,
            // Enterprise Layer
            notificationDedup_service_1.NotificationDedupService,
            notificationRateLimiter_service_1.NotificationRateLimiterService,
            notificationMetrics_service_1.NotificationMetricsService,
            // Providers
            emailProvider_service_1.EmailProviderService,
            pushProvider_service_1.PushProviderService,
            smsProvider_service_1.SmsProviderService,
            // Worker
            notification_worker_1.NotificationWorker,
        ],
        exports: [
            notificationCreator_service_1.NotificationCreatorService,
            notificationDispatcher_service_1.NotificationDispatcherService,
            notificationPreferences_service_1.NotificationPreferencesService,
            notificationProducer_service_1.NotificationProducerService,
            notificationRouting_service_1.NotificationRoutingService,
            notificationFailureHandler_service_1.NotificationFailureHandlerService,
            notificationOrchestrator_service_1.NotificationOrchestratorService,
            notificationClaim_service_1.NotificationClaimService,
            notificationPreferenceReconciliation_service_1.NotificationPreferenceReconciliationService,
            notificationStatus_service_1.NotificationStatusService,
        ],
    })
], NotificationModule);
