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
var RetryStrategyService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.RetryStrategyService = void 0;
const common_1 = require("@nestjs/common");
const schedule_1 = require("@nestjs/schedule");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const reminder_execution_entity_1 = require("../../../entities/reminder/reminder-execution.entity");
const deadLetterQueue_service_1 = require("./deadLetterQueue.service");
const reminderOccurrence_service_1 = require("./reminderOccurrence.service");
let RetryStrategyService = RetryStrategyService_1 = class RetryStrategyService {
    constructor(executionRepo, occurrences, deadLetterQueue) {
        this.executionRepo = executionRepo;
        this.occurrences = occurrences;
        this.deadLetterQueue = deadLetterQueue;
        this.logger = new common_1.Logger(RetryStrategyService_1.name);
        this.maxRetries = 3;
    }
    /** Scheduler owns retry dispatch; this service only controls retry eligibility. */
    async handleRetries() {
        const rows = await this.executionRepo
            .createQueryBuilder('execution')
            .leftJoinAndSelect('execution.occurrence', 'occurrence')
            .where('execution.status = :status', {
            status: reminder_execution_entity_1.ReminderExecutionStatus.FAILED,
        })
            .andWhere('execution.occurrence_id IS NOT NULL')
            .orderBy('execution.triggered_at', 'ASC')
            .take(100)
            .getMany();
        const occurrenceIds = [...new Set(rows.map((row) => row.occurrence_id))];
        for (const occurrenceId of occurrenceIds) {
            if (!occurrenceId)
                continue;
            const attempts = await this.executionRepo.count({
                where: { occurrence_id: occurrenceId },
            });
            const latest = rows
                .filter((row) => row.occurrence_id === occurrenceId)
                .sort((a, b) => b.triggered_at.getTime() - a.triggered_at.getTime())[0];
            if (!latest || latest.occurrence?.dispatched_at)
                continue;
            if (attempts >= this.maxRetries) {
                await this.deadLetterQueue.sendToDeadLetterQueue(latest, new Error(`Max retries reached (${this.maxRetries}).`));
                await this.occurrences.markDeliveryFailed(occurrenceId);
                this.logger.error(`Occurrence ${occurrenceId} delivery exhausted`);
            }
            else {
                await this.occurrences.releaseClaim(occurrenceId);
            }
        }
        return { failed: rows.length, occurrences: occurrenceIds.length };
    }
};
exports.RetryStrategyService = RetryStrategyService;
__decorate([
    (0, schedule_1.Cron)('0 */5 * * * *'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], RetryStrategyService.prototype, "handleRetries", null);
exports.RetryStrategyService = RetryStrategyService = RetryStrategyService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_execution_entity_1.ReminderExecution)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        reminderOccurrence_service_1.ReminderOccurrenceService,
        deadLetterQueue_service_1.DeadLetterQueueService])
], RetryStrategyService);
