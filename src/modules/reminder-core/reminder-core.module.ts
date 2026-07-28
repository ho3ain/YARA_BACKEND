import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from '@nestjs/config';

import { Reminder } from '../../entities/reminder/reminder.entity';
import { ReminderExecution } from '../../entities/reminder/reminder-execution.entity';

// Notification Module
import { NotificationModule } from '../notification/notification.module';

// services
import { ReminderCoreService } from './services/reminderCore.service';
import { ReminderSchedulerService } from './services/reminderScheduler.service';
import { ReminderEventService } from './services/reminderEvent.service';
import { ReminderExecutionGuardService } from './services/reminderExecutionGuard.service';
import { RetryStrategyService } from './services/retryStrategy.service';
import { FailureStateMachineService } from './services/failureStateMachine.service';
import { DeadLetterQueueService } from './services/deadLetterQueue.service';
import { ConfigurationService } from './services/configuration.service';
import { MonitoringService } from './services/monitoring.service';
import { ReminderEscalationService } from './services/reminderEscalation.service';

// controllers
import { AdminControlController } from './controllers/adminControl.controller';

// listeners
import { MedicationReminderListener } from './listeners/medicationReminder.listener';

@Module({
  imports: [
    TypeOrmModule.forFeature([Reminder, ReminderExecution]),

    // Global modules
    EventEmitterModule,
    ScheduleModule,
    ConfigModule,

    NotificationModule,
  ],

  controllers: [AdminControlController],

  providers: [
    ReminderCoreService,
    ReminderSchedulerService,
    ReminderEventService,
    ReminderExecutionGuardService,
    RetryStrategyService,
    FailureStateMachineService,
    DeadLetterQueueService,
    ConfigurationService,
    MonitoringService,
    ReminderEscalationService,
    MedicationReminderListener,
  ],

  exports: [
    ReminderCoreService,
    FailureStateMachineService,
    DeadLetterQueueService,
    ConfigurationService,
    MonitoringService,
    ReminderEscalationService,
  ],
})
export class ReminderCoreModule {}
