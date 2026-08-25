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
var ReminderSyncService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderSyncService = void 0;
const common_1 = require("@nestjs/common");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
/**
 * Routine Reminder Sync (ROU-004).
 *
 * Routine scheduling delegates to the canonical Reminder Core. A
 * Routine that becomes ACTIVE creates Reminders via
 * `ReminderCoreService.createForActor`; cancellation uses
 * `cancelForActor`.
 *
 * The Reminder entity receives:
 *   - patient_id (Subject)
 *   - created_by_user_id (Actor)
 *   - entity_type = 'routine_item'
 *   - entity_id = RoutineItem.id
 *   - schedule_config = the canonical schedule contract (REM-004)
 *
 * The Routine domain does NOT maintain a parallel scheduler.
 */
let ReminderSyncService = ReminderSyncService_1 = class ReminderSyncService {
    constructor(reminderCore) {
        this.reminderCore = reminderCore;
        this.logger = new common_1.Logger(ReminderSyncService_1.name);
    }
    /**
     * Create (or no-op if exists) the canonical Reminder for a
     * RoutineItem. ROU-004: schedule is delegated to Reminder Core.
     */
    async syncRoutineItemReminder(actor, patient, item) {
        const existing = await this.reminderCore.findActiveReminder('routine_item', item.id);
        if (existing) {
            this.logger.debug(`Reminder already exists for routine item ${item.id}`);
            return existing;
        }
        const dto = {
            patient_id: patient.patient_id,
            created_by_user_id: actor.user_id,
            entity_type: 'routine_item',
            entity_id: item.id,
            schedule_config: item.schedule_config,
            timezone: item.timezone ?? patient.timezone ?? 'UTC',
            metadata: {
                routine_id: item.routine_id ?? null,
                block_id: item.block_id ?? null,
                item_type: item.item_type ?? null,
            },
        };
        return this.reminderCore.createForActor(actor, dto);
    }
    /**
     * Cancel the canonical Reminder for a RoutineItem.
     * `actor` is the user performing the cancel.
     */
    async cancelRoutineItemReminder(actor, itemId) {
        const existing = await this.reminderCore.findActiveReminder('routine_item', itemId);
        if (!existing)
            return null;
        return this.reminderCore.cancelForActor(actor, existing.reminder_id);
    }
};
exports.ReminderSyncService = ReminderSyncService;
exports.ReminderSyncService = ReminderSyncService = ReminderSyncService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [reminderCore_service_1.ReminderCoreService])
], ReminderSyncService);
