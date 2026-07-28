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

@Module({
  imports: [
    TypeOrmModule.forFeature([Routine, RoutineBlock, RoutineItem, RoutineTask]),
  ],

  controllers: [
    CreateRoutineController,
    CreateBlockController,
    CreateItemController,
    GetRoutineController,
    GetTodayRoutineController,
  ],

  providers: [
    CreateRoutineService,
    CreateBlockService,
    CreateItemService,
    DeleteItemService,

    GetRoutineService,
    ListRoutinesService,

    ScheduleResolverService,
    TimelineBuilderService,
    RoutineSchedulerService,

    ReminderSyncService,

    RoutineValidatorService,
    ActivateRoutineService,
  ],
})
export class RoutineModule {}
