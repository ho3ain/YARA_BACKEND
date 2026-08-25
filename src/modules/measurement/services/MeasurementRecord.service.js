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
exports.MeasurementRecordService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const measurement_definition_entity_1 = require("../../../entities/measurement/measurement-definition.entity");
const measurement_plan_entity_1 = require("../../../entities/measurement/measurement-plan.entity");
const measurement_record_component_entity_1 = require("../../../entities/measurement/measurement-record-component.entity");
const measurement_record_entity_1 = require("../../../entities/measurement/measurement-record.entity");
const audit_service_1 = require("../../audit/services/audit.service");
const measurementSubject_service_1 = require("./measurementSubject.service");
const measurementUnitConversion_service_1 = require("./measurementUnitConversion.service");
let MeasurementRecordService = class MeasurementRecordService {
    constructor(dataSource, auditService, recordRepo, planRepo, definitionRepo, unitConversion, subjectService) {
        this.dataSource = dataSource;
        this.auditService = auditService;
        this.recordRepo = recordRepo;
        this.planRepo = planRepo;
        this.definitionRepo = definitionRepo;
        this.unitConversion = unitConversion;
        this.subjectService = subjectService;
    }
    async create(actorUserId, patient, dto) {
        await this.subjectService.validateLegacyRecipient(actorUserId, patient.patient_id, dto.recipient_id);
        const definition = await this.definitionRepo.findOne({
            where: { id: dto.measurement_definition_id, is_active: true },
        });
        if (!definition)
            throw new common_1.NotFoundException('Measurement definition not found');
        let plan = null;
        if (dto.measurement_plan_id) {
            plan = await this.planRepo.findOne({
                where: { id: dto.measurement_plan_id },
            });
            if (!plan)
                throw new common_1.NotFoundException('Measurement plan not found');
            if (plan.patient_id !== patient.patient_id ||
                plan.measurement_definition_id !== definition.id) {
                throw new common_1.BadRequestException('Measurement plan does not match Patient/Definition');
            }
        }
        const normalized = await this.unitConversion.normalizeComponents(definition, dto.entered_unit_code, dto.components);
        let savedRecord;
        let savedComponents;
        try {
            const result = await this.dataSource.transaction(async (manager) => {
                const record = await manager.save(manager.create(measurement_record_entity_1.MeasurementRecord, {
                    measurement_plan_id: plan?.id ?? null,
                    measurement_definition_id: definition.id,
                    patient_id: patient.patient_id,
                    recorded_by_user_id: actorUserId,
                    owner_user_id: actorUserId,
                    recipient_id: dto.recipient_id ?? null,
                    source: dto.source,
                    entered_unit_code: dto.entered_unit_code,
                    normalized_unit_code: normalized.normalized_unit_code,
                    recorded_at: new Date(),
                    note: dto.note ?? null,
                    legacy_source: null,
                    legacy_source_id: null,
                }));
                const components = normalized.components.map((component) => manager.create(measurement_record_component_entity_1.MeasurementRecordComponent, {
                    measurement_record_id: record.id,
                    component_key: component.component_key,
                    value: component.value,
                    normalized_value: component.normalized_value,
                }));
                const persisted = await manager.save(measurement_record_component_entity_1.MeasurementRecordComponent, components);
                return { record, components: persisted };
            });
            savedRecord = result.record;
            savedComponents = result.components;
        }
        catch (error) {
            if (typeof error === 'object' &&
                error !== null &&
                'code' in error &&
                error.code === '23505') {
                throw new common_1.ConflictException('Duplicate measurement component key');
            }
            throw error;
        }
        await this.auditService.log({
            entityType: 'measurement_record',
            entityId: savedRecord.id,
            action: 'create',
            userId: actorUserId,
            payload: {
                patient_id: patient.patient_id,
                measurement_definition_id: definition.id,
            },
        });
        return { ...savedRecord, components: savedComponents };
    }
    async list(patientId) {
        return this.recordRepo.find({
            where: { patient_id: patientId },
            relations: ['measurement_definition', 'components'],
            order: { recorded_at: 'DESC' },
        });
    }
    async getForPatient(patientId, recordId) {
        const record = await this.recordRepo.findOne({
            where: { id: recordId, patient_id: patientId },
            relations: ['measurement_definition', 'components'],
        });
        if (!record)
            throw new common_1.NotFoundException('Measurement record not found');
        return record;
    }
};
exports.MeasurementRecordService = MeasurementRecordService;
exports.MeasurementRecordService = MeasurementRecordService = __decorate([
    (0, common_1.Injectable)(),
    __param(2, (0, typeorm_1.InjectRepository)(measurement_record_entity_1.MeasurementRecord)),
    __param(3, (0, typeorm_1.InjectRepository)(measurement_plan_entity_1.MeasurementPlan)),
    __param(4, (0, typeorm_1.InjectRepository)(measurement_definition_entity_1.MeasurementDefinition)),
    __metadata("design:paramtypes", [typeorm_2.DataSource,
        audit_service_1.AuditService,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        measurementUnitConversion_service_1.MeasurementUnitConversionService,
        measurementSubject_service_1.MeasurementSubjectService])
], MeasurementRecordService);
