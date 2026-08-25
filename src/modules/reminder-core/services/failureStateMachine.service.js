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
exports.FailureStateMachineService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const reminder_execution_entity_1 = require("../../../entities/reminder/reminder-execution.entity");
/**
 * @deprecated Technical execution state is now handled by ReminderCoreService
 * and RetryStrategyService. Kept as a compatibility adapter for old callers.
 */
let FailureStateMachineService = class FailureStateMachineService {
    constructor(executionRepo) {
        this.executionRepo = executionRepo;
    }
    async handleFailure(_reminder, execution, error) {
        execution.status = reminder_execution_entity_1.ReminderExecutionStatus.FAILED;
        execution.error_message = error.message;
        await this.executionRepo.save(execution);
    }
    async handleSuccess(_reminder, execution) {
        execution.status = reminder_execution_entity_1.ReminderExecutionStatus.SUCCESS;
        execution.error_message = null;
        await this.executionRepo.save(execution);
    }
};
exports.FailureStateMachineService = FailureStateMachineService;
exports.FailureStateMachineService = FailureStateMachineService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_execution_entity_1.ReminderExecution)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], FailureStateMachineService);
