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
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderExecution = exports.ReminderExecutionStatus = void 0;
const typeorm_1 = require("typeorm");
const reminder_entity_1 = require("./reminder.entity");
const reminder_occurrence_entity_1 = require("./reminder-occurrence.entity");
/** Technical delivery-attempt states, separate from Patient action states. */
var ReminderExecutionStatus;
(function (ReminderExecutionStatus) {
    ReminderExecutionStatus["PROCESSING"] = "processing";
    ReminderExecutionStatus["SUCCESS"] = "success";
    ReminderExecutionStatus["FAILED"] = "failed";
    ReminderExecutionStatus["DEAD_LETTERED"] = "dead_lettered";
})(ReminderExecutionStatus || (exports.ReminderExecutionStatus = ReminderExecutionStatus = {}));
let ReminderExecution = class ReminderExecution {
};
exports.ReminderExecution = ReminderExecution;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ReminderExecution.prototype, "execution_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], ReminderExecution.prototype, "reminder_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ReminderExecution.prototype, "occurrence_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'integer', default: 1 }),
    __metadata("design:type", Number)
], ReminderExecution.prototype, "attempt_number", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], ReminderExecution.prototype, "triggered_at", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 30,
        default: ReminderExecutionStatus.PROCESSING,
    }),
    __metadata("design:type", String)
], ReminderExecution.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], ReminderExecution.prototype, "error_message", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], ReminderExecution.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_entity_1.Reminder, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'reminder_id' }),
    __metadata("design:type", reminder_entity_1.Reminder)
], ReminderExecution.prototype, "reminder", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_occurrence_entity_1.ReminderOccurrence, {
        nullable: true,
        onDelete: 'SET NULL',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'occurrence_id' }),
    __metadata("design:type", reminder_occurrence_entity_1.ReminderOccurrence)
], ReminderExecution.prototype, "occurrence", void 0);
exports.ReminderExecution = ReminderExecution = __decorate([
    (0, typeorm_1.Entity)({ schema: 'reminder', name: 'reminder_execution' }),
    (0, typeorm_1.Index)(['reminder_id']),
    (0, typeorm_1.Index)(['occurrence_id']),
    (0, typeorm_1.Index)('UQ_reminder_execution_occurrence_attempt', ['occurrence_id', 'attempt_number'], { unique: true, where: '"occurrence_id" IS NOT NULL' })
], ReminderExecution);
