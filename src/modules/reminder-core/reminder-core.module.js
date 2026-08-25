"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderCoreModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const event_emitter_1 = require("@nestjs/event-emitter");
const schedule_1 = require("@nestjs/schedule");
const typeorm_1 = require("@nestjs/typeorm");
const reminder_execution_entity_1 = require("../../entities/reminder/reminder-execution.entity");
const reminder_occurrence_entity_1 = require("../../entities/reminder/reminder-occurrence.entity");
const reminder_entity_1 = require("../../entities/reminder/reminder.entity");
const patient_entity_1 = require("../../entities/user-profiles/patient.entity");
const audit_module_1 = require("../audit/audit.module");
const notification_module_1 = require("../notification/notification.module");
const userProfile_module_1 = require("../userProfile/userProfile.module");
const adminControl_controller_1 = require("./controllers/adminControl.controller");
const reminder_controller_1 = require("./controllers/reminder.controller");
const medicationReminder_listener_1 = require("./listeners/medicationReminder.listener");
const configuration_service_1 = require("./services/configuration.service");
const deadLetterQueue_service_1 = require("./services/deadLetterQueue.service");
const monitoring_service_1 = require("./services/monitoring.service");
const reminderCore_service_1 = require("./services/reminderCore.service");
const reminderEscalation_service_1 = require("./services/reminderEscalation.service");
const reminderEvent_service_1 = require("./services/reminderEvent.service");
const reminderOccurrence_service_1 = require("./services/reminderOccurrence.service");
const reminderScheduler_service_1 = require("./services/reminderScheduler.service");
const retryStrategy_service_1 = require("./services/retryStrategy.service");
let ReminderCoreModule = class ReminderCoreModule {
};
exports.ReminderCoreModule = ReminderCoreModule;
exports.ReminderCoreModule = ReminderCoreModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                reminder_entity_1.Reminder,
                reminder_occurrence_entity_1.ReminderOccurrence,
                reminder_execution_entity_1.ReminderExecution,
                patient_entity_1.Patient,
            ]),
            event_emitter_1.EventEmitterModule,
            schedule_1.ScheduleModule,
            config_1.ConfigModule,
            notification_module_1.NotificationModule,
            userProfile_module_1.UserProfileModule,
            audit_module_1.AuditModule,
        ],
        controllers: [reminder_controller_1.ReminderController, adminControl_controller_1.AdminControlController],
        providers: [
            reminderCore_service_1.ReminderCoreService,
            reminderOccurrence_service_1.ReminderOccurrenceService,
            reminderScheduler_service_1.ReminderSchedulerService,
            reminderEvent_service_1.ReminderEventService,
            retryStrategy_service_1.RetryStrategyService,
            deadLetterQueue_service_1.DeadLetterQueueService,
            configuration_service_1.ConfigurationService,
            monitoring_service_1.MonitoringService,
            reminderEscalation_service_1.ReminderEscalationService,
            medicationReminder_listener_1.MedicationReminderListener,
        ],
        exports: [
            reminderCore_service_1.ReminderCoreService,
            reminderOccurrence_service_1.ReminderOccurrenceService,
            deadLetterQueue_service_1.DeadLetterQueueService,
            configuration_service_1.ConfigurationService,
            monitoring_service_1.MonitoringService,
            reminderEscalation_service_1.ReminderEscalationService,
        ],
    })
], ReminderCoreModule);
