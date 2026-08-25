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
var DeadLetterQueueService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeadLetterQueueService = void 0;
// src/modules/reminder-core/services/deadLetterQueue.service.ts
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const schedule_1 = require("@nestjs/schedule");
const reminder_entity_1 = require("../../../entities/reminder/reminder.entity");
// Make sure this import correctly brings in ReminderExecutionStatus
const reminder_execution_entity_1 = require("../../../entities/reminder/reminder-execution.entity");
let DeadLetterQueueService = DeadLetterQueueService_1 = class DeadLetterQueueService {
    constructor(reminderRepo, executionRepo) {
        this.reminderRepo = reminderRepo;
        this.executionRepo = executionRepo;
        this.logger = new common_1.Logger(DeadLetterQueueService_1.name);
    }
    async processDeadLetterQueue() {
        this.logger.log('Processing Dead Letter Queue...');
        // Now, FindOptionsWhere should correctly understand ReminderExecutionStatus
        const whereClause = {
            status: reminder_execution_entity_1.ReminderExecutionStatus.DEAD_LETTERED,
        };
        const deadLetteredExecutions = await this.executionRepo.find({
            where: whereClause,
            order: { triggered_at: 'ASC' },
        });
        if (deadLetteredExecutions.length === 0) {
            this.logger.log('Dead Letter Queue is empty.');
            return;
        }
        this.logger.log(`Found ${deadLetteredExecutions.length} items in Dead Letter Queue.`);
        for (const execution of deadLetteredExecutions) {
            try {
                const reminder = await this.reminderRepo.findOneBy({
                    reminder_id: execution.reminder_id,
                });
                if (!reminder) {
                    this.logger.warn(`Reminder not found for DLQ item ID: ${execution.execution_id}. Skipping.`);
                    continue;
                }
                this.logger.error(`Reminder ID: ${reminder.reminder_id} is in Dead Letter Queue due to permanent failure. ` +
                    `Execution ID: ${execution.execution_id}, Error: ${execution.error_message}`);
            }
            catch (error) {
                this.logger.error(`Error processing DLQ item ID ${execution.execution_id}: ${error.message}`, error.stack);
            }
        }
    }
    async sendToDeadLetterQueue(execution, error) {
        this.logger.error(`Moving execution ID ${execution.execution_id} to Dead Letter Queue. Error: ${error.message}`, error.stack);
        // Use the enum directly here as well
        execution.status = reminder_execution_entity_1.ReminderExecutionStatus.DEAD_LETTERED;
        execution.error_message = error.message;
        try {
            await this.executionRepo.save(execution);
            this.logger.log(`Execution ${execution.execution_id} successfully moved to DLQ.`);
        }
        catch (saveError) {
            this.logger.error(`Failed to save execution ${execution.execution_id} to DLQ: ${saveError.message}`, saveError.stack);
        }
    }
};
exports.DeadLetterQueueService = DeadLetterQueueService;
__decorate([
    (0, schedule_1.Cron)('0 * * * *') // Run once an hour
    ,
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], DeadLetterQueueService.prototype, "processDeadLetterQueue", null);
exports.DeadLetterQueueService = DeadLetterQueueService = DeadLetterQueueService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_entity_1.Reminder)),
    __param(1, (0, typeorm_1.InjectRepository)(reminder_execution_entity_1.ReminderExecution)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], DeadLetterQueueService);
