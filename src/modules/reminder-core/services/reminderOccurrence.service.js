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
exports.ReminderOccurrenceService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const crypto_1 = require("crypto");
const luxon_1 = require("luxon");
const typeorm_2 = require("typeorm");
const reminder_occurrence_entity_1 = require("../../../entities/reminder/reminder-occurrence.entity");
const reminder_entity_1 = require("../../../entities/reminder/reminder.entity");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const reminder_occurrence_status_enum_1 = require("../enums/reminder-occurrence-status.enum");
const reminder_status_enum_1 = require("../enums/reminder-status.enum");
const reminderSchedule_util_1 = require("../utils/reminderSchedule.util");
let ReminderOccurrenceService = class ReminderOccurrenceService {
    constructor(occurrenceRepo, reminderRepo, patientAccess, dataSource) {
        this.occurrenceRepo = occurrenceRepo;
        this.reminderRepo = reminderRepo;
        this.patientAccess = patientAccess;
        this.dataSource = dataSource;
    }
    async generateRange(reminder, from, to) {
        if (!reminder.patient_id || reminder.status !== reminder_status_enum_1.ReminderStatus.ACTIVE) {
            return 0;
        }
        const dueTimes = reminderSchedule_util_1.ReminderScheduleUtil.generateOccurrences(reminder.schedule_config, reminder.timezone, from, to);
        if (!dueTimes.length)
            return 0;
        const result = await this.occurrenceRepo
            .createQueryBuilder()
            .insert()
            .into(reminder_occurrence_entity_1.ReminderOccurrence)
            .values(dueTimes.map((due_at) => ({
            reminder_id: reminder.reminder_id,
            patient_id: reminder.patient_id,
            due_at,
            status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE,
        })))
            .orIgnore()
            .execute();
        return result.identifiers.length;
    }
    async generatePatientRange(patientId, from, to) {
        const reminders = await this.reminderRepo.find({
            where: { patient_id: patientId, status: reminder_status_enum_1.ReminderStatus.ACTIVE },
        });
        let created = 0;
        for (const reminder of reminders) {
            created += await this.generateRange(reminder, from, to);
        }
        return created;
    }
    async getTodayForActor(actor, requestedPatientId, date) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, requestedPatientId, caregiver_permission_enum_1.CaregiverPermission.MANAGE_REMINDERS);
        const day = date
            ? luxon_1.DateTime.fromISO(date, { zone: patient.timezone })
            : luxon_1.DateTime.now().setZone(patient.timezone);
        const from = day.startOf('day').toUTC().toJSDate();
        const to = day.endOf('day').toUTC().toJSDate();
        await this.generatePatientRange(patient.patient_id, from, to);
        return this.occurrenceRepo.find({
            where: { patient_id: patient.patient_id, due_at: (0, typeorm_2.Between)(from, to) },
            relations: ['reminder'],
            order: { due_at: 'ASC' },
        });
    }
    async getHistoryForActor(actor, requestedPatientId, from, to) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, requestedPatientId, caregiver_permission_enum_1.CaregiverPermission.MANAGE_REMINDERS);
        return this.occurrenceRepo.find({
            where: { patient_id: patient.patient_id, due_at: (0, typeorm_2.Between)(from, to) },
            relations: ['reminder'],
            order: { due_at: 'DESC' },
        });
    }
    async applyAction(actor, occurrenceId, targetStatus, reason) {
        const occurrence = await this.occurrenceRepo.findOne({
            where: { occurrence_id: occurrenceId },
            relations: ['reminder'],
        });
        if (!occurrence)
            throw new common_1.NotFoundException('Reminder occurrence not found');
        await this.patientAccess.resolvePatientForActor(actor, occurrence.patient_id, caregiver_permission_enum_1.CaregiverPermission.MANAGE_REMINDERS);
        if (occurrence.status === targetStatus)
            return occurrence;
        if (occurrence.status !== reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE) {
            throw new common_1.ConflictException(`Cannot change occurrence from ${occurrence.status} to ${targetStatus}`);
        }
        if (![
            reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.COMPLETED,
            reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.SKIPPED,
            reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.MISSED,
        ].includes(targetStatus)) {
            throw new common_1.ConflictException('Invalid reminder occurrence action');
        }
        occurrence.status = targetStatus;
        occurrence.actioned_at = new Date();
        occurrence.actioned_by_user_id = actor.user_id;
        occurrence.action_reason = reason ?? null;
        occurrence.claim_token = null;
        occurrence.claimed_at = null;
        return this.occurrenceRepo.save(occurrence);
    }
    async createImmediate(reminder) {
        if (!reminder.patient_id) {
            throw new common_1.ConflictException('Reminder patient ownership is not resolved');
        }
        return this.occurrenceRepo.save(this.occurrenceRepo.create({
            reminder_id: reminder.reminder_id,
            patient_id: reminder.patient_id,
            due_at: new Date(),
            status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE,
            claim_token: (0, crypto_1.randomUUID)(),
            claimed_at: new Date(),
            dispatched_at: null,
            delivery_failed_at: null,
            actioned_at: null,
            actioned_by_user_id: null,
            action_reason: null,
        }));
    }
    async cancelFuture(reminderId, from = new Date()) {
        return this.occurrenceRepo.update({
            reminder_id: reminderId,
            status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE,
            due_at: (0, typeorm_2.MoreThan)(from),
        }, { status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.CANCELLED });
    }
    async claimDue(limit = 50) {
        const claimToken = (0, crypto_1.randomUUID)();
        return this.dataSource.transaction(async (manager) => {
            return manager.query(`
        WITH candidates AS (
          SELECT occurrence_id
          FROM reminder.reminder_occurrences
          WHERE status = $1
            AND due_at <= NOW()
            AND dispatched_at IS NULL
            AND delivery_failed_at IS NULL
            AND (claimed_at IS NULL OR claimed_at < NOW() - INTERVAL '5 minutes')
          ORDER BY due_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT $2
        )
        UPDATE reminder.reminder_occurrences occurrence
        SET claim_token = $3, claimed_at = NOW(), updated_at = NOW()
        FROM candidates
        WHERE occurrence.occurrence_id = candidates.occurrence_id
        RETURNING occurrence.*
        `, [reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE, limit, claimToken]);
        });
    }
    async markDispatched(occurrenceId) {
        await this.occurrenceRepo.update({ occurrence_id: occurrenceId }, { dispatched_at: new Date(), claim_token: null, claimed_at: null });
    }
    async markDeliveryFailed(occurrenceId) {
        await this.occurrenceRepo.update({ occurrence_id: occurrenceId }, {
            delivery_failed_at: new Date(),
            claim_token: null,
            claimed_at: null,
        });
    }
    async releaseClaim(occurrenceId) {
        await this.occurrenceRepo.update({ occurrence_id: occurrenceId }, { claim_token: null, claimed_at: null });
    }
};
exports.ReminderOccurrenceService = ReminderOccurrenceService;
exports.ReminderOccurrenceService = ReminderOccurrenceService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_occurrence_entity_1.ReminderOccurrence)),
    __param(1, (0, typeorm_1.InjectRepository)(reminder_entity_1.Reminder)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        patientAccess_service_1.PatientAccessService,
        typeorm_2.DataSource])
], ReminderOccurrenceService);
