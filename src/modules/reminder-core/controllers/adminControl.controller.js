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
var AdminControlController_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AdminControlController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const reminder_entity_1 = require("../../../entities/reminder/reminder.entity");
const audit_service_1 = require("../../audit/services/audit.service");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const reminderCore_service_1 = require("../services/reminderCore.service");
const reminderScheduler_service_1 = require("../services/reminderScheduler.service");
let AdminControlController = AdminControlController_1 = class AdminControlController {
    constructor(reminderRepo, reminderCore, scheduler, audit) {
        this.reminderRepo = reminderRepo;
        this.reminderCore = reminderCore;
        this.scheduler = scheduler;
        this.audit = audit;
        this.logger = new common_1.Logger(AdminControlController_1.name);
    }
    findAll() {
        return this.reminderRepo.find();
    }
    async findOne(id) {
        return this.getReminder(id);
    }
    async trigger(actor, id) {
        const reminder = await this.getReminder(id);
        await this.reminderCore.triggerReminder(reminder);
        await this.logAction(actor, reminder, 'ADMIN_TRIGGER');
        return { triggered: true };
    }
    async cancel(actor, id) {
        const reminder = await this.getReminder(id);
        const result = await this.reminderCore.cancelReminder(reminder);
        await this.logAction(actor, reminder, 'ADMIN_CANCEL');
        return result;
    }
    /** Backward-compatible route; deletion is intentionally non-destructive. */
    async deleteAsCancel(actor, id) {
        const reminder = await this.getReminder(id);
        const result = await this.reminderCore.cancelReminder(reminder);
        await this.logAction(actor, reminder, 'ADMIN_DELETE_AS_CANCEL');
        return result;
    }
    async runSchedulerNow(actor) {
        const result = await this.scheduler.processDueReminders();
        await this.audit.log({
            entityType: 'reminder_scheduler',
            entityId: actor.user_id,
            action: 'ADMIN_RUN_SCHEDULER',
            userId: actor.user_id,
            payload: result,
        });
        return result;
    }
    async getReminder(id) {
        const reminder = await this.reminderRepo.findOne({
            where: { reminder_id: id },
        });
        if (!reminder)
            throw new common_1.NotFoundException(`Reminder ${id} not found`);
        return reminder;
    }
    async logAction(actor, reminder, action) {
        await this.audit.log({
            entityType: 'reminder',
            entityId: reminder.reminder_id,
            action,
            userId: actor.user_id,
            payload: { patient_id: reminder.patient_id },
        });
        this.logger.log(`${action} reminder=${reminder.reminder_id}`);
    }
};
exports.AdminControlController = AdminControlController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AdminControlController.prototype, "findAll", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], AdminControlController.prototype, "findOne", null);
__decorate([
    (0, common_1.Post)(':id/trigger'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], AdminControlController.prototype, "trigger", null);
__decorate([
    (0, common_1.Put)(':id/cancel'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], AdminControlController.prototype, "cancel", null);
__decorate([
    (0, common_1.Delete)(':id'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], AdminControlController.prototype, "deleteAsCancel", null);
__decorate([
    (0, common_1.Post)('scheduler/run-now'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], AdminControlController.prototype, "runSchedulerNow", null);
exports.AdminControlController = AdminControlController = AdminControlController_1 = __decorate([
    (0, swagger_1.ApiTags)('reminder-core-admin'),
    (0, common_1.Controller)('admin/reminders'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_entity_1.Reminder)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        reminderCore_service_1.ReminderCoreService,
        reminderScheduler_service_1.ReminderSchedulerService,
        audit_service_1.AuditService])
], AdminControlController);
