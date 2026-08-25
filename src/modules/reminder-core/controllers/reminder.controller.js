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
exports.ReminderController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const create_reminder_dto_1 = require("../dto/create-reminder.dto");
const reminder_query_dto_1 = require("../dto/reminder-query.dto");
const trigger_reminder_dto_1 = require("../dto/trigger-reminder.dto");
const update_reminder_dto_1 = require("../dto/update-reminder.dto");
const reminder_occurrence_status_enum_1 = require("../enums/reminder-occurrence-status.enum");
const reminderCore_service_1 = require("../services/reminderCore.service");
const reminderOccurrence_service_1 = require("../services/reminderOccurrence.service");
let ReminderController = class ReminderController {
    constructor(reminders, occurrences) {
        this.reminders = reminders;
        this.occurrences = occurrences;
    }
    create(actor, dto) {
        return this.reminders.createForActor(actor, dto);
    }
    today(actor, query) {
        return this.occurrences.getTodayForActor(actor, query.patient_id, query.date);
    }
    history(actor, query) {
        const to = query.to ? new Date(query.to) : new Date();
        const from = query.from
            ? new Date(query.from)
            : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
        return this.occurrences.getHistoryForActor(actor, query.patient_id, from, to);
    }
    get(actor, id) {
        return this.reminders.getForActor(actor, id);
    }
    update(actor, id, dto) {
        return this.reminders.updateForActor(actor, id, dto);
    }
    pause(actor, id) {
        return this.reminders.pauseForActor(actor, id);
    }
    resume(actor, id) {
        return this.reminders.resumeForActor(actor, id);
    }
    cancel(actor, id) {
        return this.reminders.cancelForActor(actor, id);
    }
    complete(actor, id, dto) {
        return this.occurrences.applyAction(actor, id, reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.COMPLETED, dto.reason);
    }
    skip(actor, id, dto) {
        return this.occurrences.applyAction(actor, id, reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.SKIPPED, dto.reason);
    }
    miss(actor, id, dto) {
        return this.occurrences.applyAction(actor, id, reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.MISSED, dto.reason);
    }
};
exports.ReminderController = ReminderController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_reminder_dto_1.CreateReminderDto]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "create", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('today'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, reminder_query_dto_1.ReminderTodayQueryDto]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "today", null);
__decorate([
    (0, common_1.Get)('history'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, reminder_query_dto_1.ReminderHistoryQueryDto]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "history", null);
__decorate([
    (0, common_1.Get)(':id'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "get", null);
__decorate([
    (0, common_1.Patch)(':id'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, update_reminder_dto_1.UpdateReminderDto]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "update", null);
__decorate([
    (0, common_1.Post)(':id/pause'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "pause", null);
__decorate([
    (0, common_1.Post)(':id/resume'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "resume", null);
__decorate([
    (0, common_1.Post)(':id/cancel'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "cancel", null);
__decorate([
    (0, common_1.Post)('occurrences/:id/complete'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, trigger_reminder_dto_1.ReminderActionDto]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "complete", null);
__decorate([
    (0, common_1.Post)('occurrences/:id/skip'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, trigger_reminder_dto_1.ReminderActionDto]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "skip", null);
__decorate([
    (0, common_1.Post)('occurrences/:id/miss'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, trigger_reminder_dto_1.ReminderActionDto]),
    __metadata("design:returntype", void 0)
], ReminderController.prototype, "miss", null);
exports.ReminderController = ReminderController = __decorate([
    (0, swagger_1.ApiTags)('reminder-core'),
    (0, common_1.Controller)('reminders'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('patient', 'caregiver'),
    __metadata("design:paramtypes", [reminderCore_service_1.ReminderCoreService,
        reminderOccurrence_service_1.ReminderOccurrenceService])
], ReminderController);
