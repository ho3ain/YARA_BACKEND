"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RoutineModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const routine_entity_1 = require("src/entities/routine/routine.entity");
const routine_block_entity_1 = require("src/entities/routine/routine-block.entity");
const routine_item_entity_1 = require("src/entities/routine/routine-item.entity");
const routine_tasks_entity_1 = require("src/entities/routine/routine-tasks.entity");
const create_routine_controller_1 = require("./controllers/create-routine.controller");
const create_block_controller_1 = require("./controllers/create-block.controller");
const create_item_controller_1 = require("./controllers/create-item.controller");
const get_routine_controller_1 = require("./controllers/get-routine.controller");
const get_today_routine_controller_1 = require("./controllers/get-today-routine.controller");
const create_routine_service_1 = require("./services/create-routine.service");
const create_block_service_1 = require("./services/create-block.service");
const create_item_service_1 = require("./services/create-item.service");
const delete_item_service_1 = require("./services/delete-item.service");
const get_routine_service_1 = require("./services/get-routine.service");
const list_routines_service_1 = require("./services/list-routines.service");
const schedule_resolver_service_1 = require("./services/schedule-resolver.service");
const timeline_builder_service_1 = require("./services/timeline-builder.service");
const routine_scheduler_service_1 = require("./services/routine-scheduler.service");
const reminder_sync_service_1 = require("./services/reminder-sync.service");
const routine_validator_service_1 = require("./services/routine-validator.service");
const activate_routine_service_1 = require("./services/activate-routine.service");
const complete_task_service_1 = require("./services/complete-task.service");
const adherence_service_1 = require("./services/adherence.service");
const routine_monitor_service_1 = require("./services/routine-monitor.service");
const task_generator_service_1 = require("./services/task-generator.service");
const reminder_core_module_1 = require("../reminder-core/reminder-core.module");
const userProfile_module_1 = require("../userProfile/userProfile.module");
let RoutineModule = class RoutineModule {
};
exports.RoutineModule = RoutineModule;
exports.RoutineModule = RoutineModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                routine_entity_1.Routine,
                routine_block_entity_1.RoutineBlock,
                routine_item_entity_1.RoutineItem,
                routine_tasks_entity_1.RoutineTask,
            ]),
            reminder_core_module_1.ReminderCoreModule,
            userProfile_module_1.UserProfileModule,
        ],
        controllers: [
            create_routine_controller_1.CreateRoutineController,
            create_block_controller_1.CreateBlockController,
            create_item_controller_1.CreateItemController,
            get_routine_controller_1.GetRoutineController,
            get_today_routine_controller_1.GetTodayRoutineController,
        ],
        providers: [
            // Create / write
            create_routine_service_1.CreateRoutineService,
            create_block_service_1.CreateBlockService,
            create_item_service_1.CreateItemService,
            delete_item_service_1.DeleteItemService,
            activate_routine_service_1.ActivateRoutineService,
            // Read
            get_routine_service_1.GetRoutineService,
            list_routines_service_1.ListRoutinesService,
            // Scheduling / execution
            schedule_resolver_service_1.ScheduleResolverService,
            timeline_builder_service_1.TimelineBuilderService,
            routine_scheduler_service_1.RoutineSchedulerService,
            task_generator_service_1.TaskGeneratorService,
            complete_task_service_1.CompleteTaskService,
            adherence_service_1.AdherenceService,
            routine_monitor_service_1.RoutineMonitorService,
            reminder_sync_service_1.ReminderSyncService,
            // Validation
            routine_validator_service_1.RoutineValidatorService,
        ],
        exports: [
            routine_scheduler_service_1.RoutineSchedulerService,
            reminder_sync_service_1.ReminderSyncService,
            task_generator_service_1.TaskGeneratorService,
        ],
    })
], RoutineModule);
