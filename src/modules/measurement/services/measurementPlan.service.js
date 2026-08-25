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
exports.MeasurementPlanService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const measurement_definition_entity_1 = require("../../../entities/measurement/measurement-definition.entity");
const measurement_plan_entity_1 = require("../../../entities/measurement/measurement-plan.entity");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
const measurementSubject_service_1 = require("./measurementSubject.service");
const measurementUnitConversion_service_1 = require("./measurementUnitConversion.service");
const measurementValidation_service_1 = require("./measurementValidation.service");
let MeasurementPlanService = class MeasurementPlanService {
    constructor(planRepo, definitionRepo, validation, unitConversion, subjectService, reminderCore) {
        this.planRepo = planRepo;
        this.definitionRepo = definitionRepo;
        this.validation = validation;
        this.unitConversion = unitConversion;
        this.subjectService = subjectService;
        this.reminderCore = reminderCore;
    }
    async create(actorUserId, patient, dto) {
        this.validation.validateFrequency(dto);
        await this.subjectService.validateLegacyRecipient(actorUserId, patient.patient_id, dto.recipient_id);
        const definition = await this.definitionRepo.findOne({
            where: { id: dto.measurement_definition_id, is_active: true },
        });
        if (!definition)
            throw new common_1.NotFoundException('Measurement definition not found');
        if (!definition.supports_reminder && dto.reminder_enabled) {
            throw new common_1.BadRequestException('Definition does not support reminders');
        }
        await this.unitConversion.assertUnitAllowed(definition, dto.selected_unit_code);
        const saved = await this.planRepo.save(this.planRepo.create({
            created_by_user_id: actorUserId,
            patient_id: patient.patient_id,
            owner_user_id: actorUserId,
            recipient_id: dto.recipient_id ?? null,
            measurement_definition_id: definition.id,
            frequency_type: dto.frequency_type,
            every_x_days: dto.every_x_days ?? null,
            week_days: dto.week_days ?? null,
            times_of_day: dto.times_of_day ?? null,
            selected_unit_code: dto.selected_unit_code,
            target_config: dto.target_config ?? null,
            reminder_enabled: dto.reminder_enabled ?? true,
        }));
        if (saved.reminder_enabled) {
            await this.reminderCore.createReminder({
                patient_id: patient.patient_id,
                created_by_user_id: actorUserId,
                entity_type: 'measurement_plan',
                entity_id: saved.id,
                schedule_config: {
                    type: saved.frequency_type,
                    times: saved.times_of_day ?? undefined,
                    every_x_days: saved.every_x_days ?? undefined,
                    week_days: saved.week_days ?? undefined,
                },
                timezone: patient.timezone,
            });
        }
        return saved;
    }
    async list(patientId) {
        return this.planRepo.find({
            where: { patient_id: patientId },
            relations: ['measurement_definition'],
            order: { created_at: 'DESC' },
        });
    }
};
exports.MeasurementPlanService = MeasurementPlanService;
exports.MeasurementPlanService = MeasurementPlanService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(measurement_plan_entity_1.MeasurementPlan)),
    __param(1, (0, typeorm_1.InjectRepository)(measurement_definition_entity_1.MeasurementDefinition)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        measurementValidation_service_1.MeasurementValidationService,
        measurementUnitConversion_service_1.MeasurementUnitConversionService,
        measurementSubject_service_1.MeasurementSubjectService,
        reminderCore_service_1.ReminderCoreService])
], MeasurementPlanService);
