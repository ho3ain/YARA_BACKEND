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
exports.TaskGeneratorService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const routine_tasks_entity_1 = require("../../../entities/routine/routine-tasks.entity");
const typeorm_2 = require("typeorm");
const routine_scheduler_service_1 = require("./routine-scheduler.service");
let TaskGeneratorService = class TaskGeneratorService {
    constructor(scheduler, taskRepo) {
        this.scheduler = scheduler;
        this.taskRepo = taskRepo;
    }
    async generateTodayTasks(ownerUserId) {
        const timeline = await this.scheduler.buildTodayTimeline(ownerUserId);
        const tasks = timeline.map((t) => this.taskRepo.create({
            routine_id: t.routine_id,
            block_id: t.block_id,
            item_id: t.item_id,
            owner_user_id: ownerUserId,
            scheduled_at: t.scheduled_at,
            status: 'pending',
        }));
        return this.taskRepo.save(tasks);
    }
};
exports.TaskGeneratorService = TaskGeneratorService;
exports.TaskGeneratorService = TaskGeneratorService = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, typeorm_1.InjectRepository)(routine_tasks_entity_1.RoutineTask)),
    __metadata("design:paramtypes", [routine_scheduler_service_1.RoutineSchedulerService,
        typeorm_2.Repository])
], TaskGeneratorService);
