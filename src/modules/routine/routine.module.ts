import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Routine } from 'src/entities/routine/routine.entity';
import { RoutineBlock } from 'src/entities/routine/routine-block.entity';
import { RoutineItem } from 'src/entities/routine/routine-item.entity';
import { RoutineTask } from 'src/entities/routine/routine-tasks.entity';

import { CreateRoutineController } from './controllers/create-routine.controller';
import { CreateBlockController } from './controllers/create-block.controller';
import { CreateItemController } from './controllers/create-item.controller';
import { GetRoutineController } from './controllers/get-routine.controller';
import { GetTodayRoutineController } from './controllers/get-today-routine.controller';

import { CreateRoutineService } from './services/create-routine.service';
import { CreateBlockService } from './services/create-block.service';
import { CreateItemService } from './services/create-item.service';
import { DeleteItemService } from './services/delete-item.service';

import { GetRoutineService } from './services/get-routine.service';
import { ListRoutinesService } from './services/list-routines.service';

import { ScheduleResolverService } from './services/schedule-resolver.service';
import { TimelineBuilderService } from './services/timeline-builder.service';
import { RoutineSchedulerService } from './services/routine-scheduler.service';

import { ReminderSyncService } from './services/reminder-sync.service';
import { RoutineValidatorService } from './services/routine-validator.service';
import { ActivateRoutineService } from './services/activate-routine.service';
import { CompleteTaskService } from './services/complete-task.service';
import { AdherenceService } from './services/adherence.service';
import { RoutineMonitorService } from './services/routine-monitor.service';
import { TaskGeneratorService } from './services/task-generator.service';

import { ReminderCoreModule } from '../reminder-core/reminder-core.module';
import { UserProfileModule } from '../userProfile/userProfile.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Routine,
      RoutineBlock,
      RoutineItem,
      RoutineTask,
    ]),
    ReminderCoreModule,
    UserProfileModule,
  ],

  controllers: [
    CreateRoutineController,
    CreateBlockController,
    CreateItemController,
    // Register literal `routines/today` before parameterized `routines/:id`;
    // Express matches in registration order, so the reverse order turns the
    // today timeline into a lookup for a routine whose ID is "today".
    GetTodayRoutineController,
    GetRoutineController,
  ],

  providers: [
    // Create / write
    CreateRoutineService,
    CreateBlockService,
    CreateItemService,
    DeleteItemService,
    ActivateRoutineService,

    // Read
    GetRoutineService,
    ListRoutinesService,

    // Scheduling / execution
    ScheduleResolverService,
    TimelineBuilderService,
    RoutineSchedulerService,
    TaskGeneratorService,
    CompleteTaskService,
    AdherenceService,
    RoutineMonitorService,
    ReminderSyncService,

    // Validation
    RoutineValidatorService,
  ],

  exports: [
    RoutineSchedulerService,
    ReminderSyncService,
    TaskGeneratorService,
  ],
})
export class RoutineModule {}
