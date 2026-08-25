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
var ReminderCoreService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderCoreService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const reminder_execution_entity_1 = require("../../../entities/reminder/reminder-execution.entity");
const reminder_entity_1 = require("../../../entities/reminder/reminder.entity");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const reminder_entity_type_enum_1 = require("../enums/reminder-entity-type.enum");
const reminder_status_enum_1 = require("../enums/reminder-status.enum");
const reminderEvent_service_1 = require("./reminderEvent.service");
const reminderOccurrence_service_1 = require("./reminderOccurrence.service");
const reminderSchedule_util_1 = require("../utils/reminderSchedule.util");
let ReminderCoreService = ReminderCoreService_1 = class ReminderCoreService {
    constructor(reminderRepo, executionRepo, reminderEvent, occurrences, patientAccess) {
        this.reminderRepo = reminderRepo;
        this.executionRepo = executionRepo;
        this.reminderEvent = reminderEvent;
        this.occurrences = occurrences;
        this.patientAccess = patientAccess;
        this.logger = new common_1.Logger(ReminderCoreService_1.name);
    }
    async findActiveReminder(entityType, entityId) {
        return this.reminderRepo.findOne({
            where: {
                entity_type: entityType,
                entity_id: entityId,
                status: reminder_status_enum_1.ReminderStatus.ACTIVE,
            },
        });
    }
    async createReminder(dto) {
        if (!Object.values(reminder_entity_type_enum_1.ReminderEntityType).includes(dto.entity_type)) {
            throw new common_1.BadRequestException('Unsupported reminder entity type');
        }
        const now = new Date();
        const schedule = reminderSchedule_util_1.ReminderScheduleUtil.normalize(dto.schedule_config, now);
        const nextTrigger = reminderSchedule_util_1.ReminderScheduleUtil.calculateNextTrigger(schedule, dto.timezone ?? 'UTC', now);
        const reminder = await this.reminderRepo.save(this.reminderRepo.create({
            patient_id: dto.patient_id ?? null,
            created_by_user_id: dto.created_by_user_id ?? null,
            user_id: dto.user_id ?? null,
            entity_type: dto.entity_type,
            entity_id: dto.entity_id,
            schedule_config: schedule,
            metadata: dto.metadata ?? null,
            timezone: dto.timezone ?? 'UTC',
            next_trigger_at: nextTrigger,
            is_active: true,
            status: reminder_status_enum_1.ReminderStatus.ACTIVE,
            execution_count: 0,
        }));
        await this.occurrences.generateRange(reminder, now, new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000));
        return reminder;
    }
    async createForActor(actor, dto) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, dto.patient_id, caregiver_permission_enum_1.CaregiverPermission.MANAGE_REMINDERS);
        return this.createReminder({
            ...dto,
            patient_id: patient.patient_id,
            created_by_user_id: actor.user_id,
            user_id: undefined,
        });
    }
    async getForActor(actor, reminderId) {
        const reminder = await this.reminderRepo.findOne({
            where: { reminder_id: reminderId },
        });
        if (!reminder)
            throw new common_1.NotFoundException('Reminder not found');
        if (!reminder.patient_id) {
            throw new common_1.NotFoundException('Reminder patient ownership is unresolved');
        }
        await this.patientAccess.resolvePatientForActor(actor, reminder.patient_id, caregiver_permission_enum_1.CaregiverPermission.MANAGE_REMINDERS);
        return reminder;
    }
    async updateForActor(actor, reminderId, dto) {
        const reminder = await this.getForActor(actor, reminderId);
        const now = new Date();
        if (dto.schedule_config) {
            reminder.schedule_config = reminderSchedule_util_1.ReminderScheduleUtil.normalize(dto.schedule_config, now);
        }
        if (dto.timezone)
            reminder.timezone = dto.timezone;
        if (dto.metadata)
            reminder.metadata = dto.metadata;
        reminder.next_trigger_at = reminderSchedule_util_1.ReminderScheduleUtil.calculateNextTrigger(reminder.schedule_config, reminder.timezone, now);
        await this.occurrences.cancelFuture(reminder.reminder_id, now);
        const saved = await this.reminderRepo.save(reminder);
        if (saved.status === reminder_status_enum_1.ReminderStatus.ACTIVE) {
            await this.occurrences.generateRange(saved, now, new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000));
        }
        return saved;
    }
    async pauseForActor(actor, reminderId) {
        const reminder = await this.getForActor(actor, reminderId);
        if (reminder.status === reminder_status_enum_1.ReminderStatus.PAUSED)
            return reminder;
        if (reminder.status === reminder_status_enum_1.ReminderStatus.CANCELLED)
            return reminder;
        reminder.status = reminder_status_enum_1.ReminderStatus.PAUSED;
        reminder.is_active = false;
        reminder.next_trigger_at = null;
        await this.occurrences.cancelFuture(reminderId);
        return this.reminderRepo.save(reminder);
    }
    async resumeForActor(actor, reminderId) {
        const reminder = await this.getForActor(actor, reminderId);
        if (reminder.status === reminder_status_enum_1.ReminderStatus.CANCELLED)
            return reminder;
        if (reminder.status === reminder_status_enum_1.ReminderStatus.ACTIVE)
            return reminder;
        const now = new Date();
        reminder.status = reminder_status_enum_1.ReminderStatus.ACTIVE;
        reminder.is_active = true;
        reminder.next_trigger_at = reminderSchedule_util_1.ReminderScheduleUtil.calculateNextTrigger(reminder.schedule_config, reminder.timezone, now);
        const saved = await this.reminderRepo.save(reminder);
        await this.occurrences.generateRange(saved, now, new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000));
        return saved;
    }
    async cancelForActor(actor, reminderId) {
        const reminder = await this.getForActor(actor, reminderId);
        return this.cancelReminder(reminder);
    }
    async cancelReminderByEntity(entityType, entityId) {
        const reminder = await this.findActiveReminder(entityType, entityId);
        if (!reminder)
            return null;
        return this.cancelReminder(reminder);
    }
    async cancelReminder(reminder) {
        if (reminder.status === reminder_status_enum_1.ReminderStatus.CANCELLED)
            return reminder;
        reminder.status = reminder_status_enum_1.ReminderStatus.CANCELLED;
        reminder.is_active = false;
        reminder.next_trigger_at = null;
        await this.occurrences.cancelFuture(reminder.reminder_id);
        return this.reminderRepo.save(reminder);
    }
    async triggerOccurrence(occurrence) {
        const reminder = await this.reminderRepo.findOne({
            where: { reminder_id: occurrence.reminder_id },
        });
        if (!reminder)
            throw new common_1.NotFoundException('Reminder not found');
        const attemptNumber = (await this.executionRepo.count({
            where: { occurrence_id: occurrence.occurrence_id },
        })) + 1;
        const execution = await this.executionRepo.save(this.executionRepo.create({
            reminder_id: reminder.reminder_id,
            occurrence_id: occurrence.occurrence_id,
            attempt_number: attemptNumber,
            triggered_at: new Date(),
            status: reminder_execution_entity_1.ReminderExecutionStatus.PROCESSING,
            error_message: null,
        }));
        try {
            await this.reminderEvent.emitReminder(reminder, occurrence);
            execution.status = reminder_execution_entity_1.ReminderExecutionStatus.SUCCESS;
            await this.executionRepo.save(execution);
            reminder.last_triggered_at = new Date();
            reminder.execution_count += 1;
            reminder.next_trigger_at = reminderSchedule_util_1.ReminderScheduleUtil.calculateNextTrigger(reminder.schedule_config, reminder.timezone, new Date(occurrence.due_at.getTime() + 1));
            await this.reminderRepo.save(reminder);
            await this.occurrences.markDispatched(occurrence.occurrence_id);
            return execution;
        }
        catch (error) {
            execution.status = reminder_execution_entity_1.ReminderExecutionStatus.FAILED;
            execution.error_message =
                error instanceof Error ? error.message : 'Reminder dispatch failed';
            await this.executionRepo.save(execution);
            await this.occurrences.releaseClaim(occurrence.occurrence_id);
            throw error;
        }
    }
    /** Legacy/admin compatibility: create a persistent immediate occurrence. */
    async triggerReminder(reminder) {
        const occurrence = await this.occurrences.createImmediate(reminder);
        await this.triggerOccurrence(occurrence);
    }
};
exports.ReminderCoreService = ReminderCoreService;
exports.ReminderCoreService = ReminderCoreService = ReminderCoreService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_entity_1.Reminder)),
    __param(1, (0, typeorm_1.InjectRepository)(reminder_execution_entity_1.ReminderExecution)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        reminderEvent_service_1.ReminderEventService,
        reminderOccurrence_service_1.ReminderOccurrenceService,
        patientAccess_service_1.PatientAccessService])
], ReminderCoreService);
