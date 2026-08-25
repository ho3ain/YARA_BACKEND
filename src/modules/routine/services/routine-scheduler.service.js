"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RoutineSchedulerService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const routine_entity_1 = require("../../../entities/routine/routine.entity");
const routine_status_enum_1 = require("../enums/routine-status.enum");
const schedule_resolver_service_1 = require("./schedule-resolver.service");
const timeline_builder_service_1 = require("./timeline-builder.service");
/**
 * RoutineSchedulerService.
 *
 * This service computes the timeline of RoutineItems that should
 * occur today for an actor. It does NOT generate Reminder
 * occurrences directly — that is delegated to the canonical
 * Reminder Core via ReminderSyncService when a RoutineItem is
 * created/updated. This method is read-only and is safe to call
 * from a controller.
 */
let RoutineSchedulerService = class RoutineSchedulerService {
    constructor(routineRepo, resolver, timelineBuilder) {
        this.routineRepo = routineRepo;
        this.resolver = resolver;
        this.timelineBuilder = timelineBuilder;
    }
    async buildTodayTimeline(ownerUserId) {
        const today = new Date();
        const routines = await this.routineRepo
            .createQueryBuilder('routine')
            .leftJoinAndSelect('routine.blocks', 'block')
            .leftJoinAndSelect('block.items', 'item')
            .where('routine.owner_user_id = :ownerUserId', { ownerUserId })
            .andWhere('routine.status = :status', {
            status: routine_status_enum_1.RoutineStatus.ACTIVE,
        })
            .getMany();
        const resolvedItems = [];
        for (const routine of routines) {
            for (const block of routine.blocks ?? []) {
                const items = block.items ?? [];
                for (const item of items) {
                    const times = this.resolver.resolve(item.schedule_type, item.schedule_config, today);
                    for (const time of times) {
                        resolvedItems.push({
                            routine_id: routine.id,
                            block_id: block.id,
                            item_id: item.id,
                            item_type: item.item_type,
                            reference_id: item.reference_id ?? null,
                            scheduled_at: time,
                            instructions: item.instructions ?? null,
                        });
                    }
                }
            }
        }
        return this.timelineBuilder.build(resolvedItems);
    }
};
exports.RoutineSchedulerService = RoutineSchedulerService;
exports.RoutineSchedulerService = RoutineSchedulerService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(routine_entity_1.Routine)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        schedule_resolver_service_1.ScheduleResolverService,
        timeline_builder_service_1.TimelineBuilderService])
], RoutineSchedulerService);
