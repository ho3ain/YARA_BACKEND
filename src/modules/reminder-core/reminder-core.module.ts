import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ReminderExecution } from '../../entities/reminder/reminder-execution.entity';
import { ReminderOccurrence } from '../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../entities/reminder/reminder.entity';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { User } from 'src/entities/auth/user.entity';
import { AuditModule } from '../audit/audit.module';
import { NotificationModule } from '../notification/notification.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { AdminControlController } from './controllers/adminControl.controller';
import { ReminderController } from './controllers/reminder.controller';
import { MedicationReminderListener } from './listeners/medicationReminder.listener';
import { ConfigurationService } from './services/configuration.service';
import { DeadLetterQueueService } from './services/deadLetterQueue.service';
import { MonitoringService } from './services/monitoring.service';
import { ReminderCoreService } from './services/reminderCore.service';
import { ReminderEscalationService } from './services/reminderEscalation.service';
import { ReminderEventService } from './services/reminderEvent.service';
import { ReminderOccurrenceService } from './services/reminderOccurrence.service';
import { ReminderSchedulerService } from './services/reminderScheduler.service';
import { RetryStrategyService } from './services/retryStrategy.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Reminder,
      ReminderOccurrence,
      ReminderExecution,
      Patient,
      User,
    ]),
    EventEmitterModule,
    ScheduleModule,
    ConfigModule,
    NotificationModule,
    UserProfileModule,
    AuditModule,
  ],
  controllers: [ReminderController, AdminControlController],
  providers: [
    ReminderCoreService,
    ReminderOccurrenceService,
    ReminderSchedulerService,
    ReminderEventService,
    RetryStrategyService,
    DeadLetterQueueService,
    ConfigurationService,
    MonitoringService,
    ReminderEscalationService,
    MedicationReminderListener,
  ],
  exports: [
    ReminderCoreService,
    ReminderOccurrenceService,
    DeadLetterQueueService,
    ConfigurationService,
    MonitoringService,
    ReminderEscalationService,
  ],
})
export class ReminderCoreModule {}
