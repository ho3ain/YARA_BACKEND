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
var _a;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderEventService = void 0;
const common_1 = require("@nestjs/common");
const event_emitter_1 = require("@nestjs/event-emitter");
const reminder_event_contract_1 = require("../contracts/reminder-event.contract");
let ReminderEventService = class ReminderEventService {
    constructor(eventEmitter) {
        this.eventEmitter = eventEmitter;
    }
    async emitReminder(reminder, occurrence) {
        const occurredAt = new Date();
        const actorUserId = reminder.created_by_user_id ?? reminder.user_id ?? null;
        const payload = {
            version: reminder_event_contract_1.REMINDER_EVENT_VERSION,
            event_type: reminder_event_contract_1.REMINDER_DUE_EVENT,
            source: 'reminder-core',
            occurred_at: occurredAt,
            subject: { patient_id: occurrence.patient_id },
            actor: { user_id: actorUserId },
            reminder: {
                reminder_id: reminder.reminder_id,
                entity_type: reminder.entity_type,
                entity_id: reminder.entity_id,
            },
            occurrence: {
                occurrence_id: occurrence.occurrence_id,
                due_at: occurrence.due_at,
            },
            reminderId: reminder.reminder_id,
            entityId: reminder.entity_id,
            userId: actorUserId,
            triggeredAt: occurredAt,
        };
        await this.eventEmitter.emitAsync(`reminder.trigger.${reminder.entity_type}`, payload);
        return payload;
    }
};
exports.ReminderEventService = ReminderEventService;
exports.ReminderEventService = ReminderEventService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [typeof (_a = typeof event_emitter_1.EventEmitter2 !== "undefined" && event_emitter_1.EventEmitter2) === "function" ? _a : Object])
], ReminderEventService);
