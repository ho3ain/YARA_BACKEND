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
exports.MedicationPlanService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_plan_entity_1 = require("../../../entities/medication/medication-plan.entity");
const medication_plan_schedule_contract_1 = require("../contracts/medication-plan-schedule.contract");
const patientMedication_service_1 = require("./patientMedication.service");
let MedicationPlanService = class MedicationPlanService {
    constructor(medicationPlanRepo, patientMedicationService) {
        this.medicationPlanRepo = medicationPlanRepo;
        this.patientMedicationService = patientMedicationService;
    }
    normalizeSchedule(input, existing) {
        const planType = (0, medication_plan_schedule_contract_1.normalizeMedicationPlanType)(input.plan_type ?? existing?.plan_type);
        if (!planType)
            throw new common_1.BadRequestException('Unsupported medication plan type');
        const rawUnit = input.frequency_unit ?? existing?.frequency_unit;
        const frequencyUnit = rawUnit
            ? (0, medication_plan_schedule_contract_1.normalizeMedicationIntervalUnit)(rawUnit)
            : null;
        if (rawUnit && !frequencyUnit) {
            throw new common_1.BadRequestException('Unsupported medication interval unit');
        }
        const schedule = {
            plan_type: planType,
            frequency_count: input.frequency_count ?? existing?.frequency_count ?? null,
            frequency_unit: frequencyUnit,
            specific_days: input.specific_days ?? existing?.specific_days ?? null,
            time_of_day: input.time_of_day ?? existing?.time_of_day ?? null,
            cycle_on_days: input.cycle_on_days ?? existing?.cycle_on_days ?? null,
            cycle_off_days: input.cycle_off_days ?? existing?.cycle_off_days ?? null,
        };
        (0, medication_plan_schedule_contract_1.validateMedicationSchedule)(schedule);
        return schedule;
    }
    async createMedicationPlan(patientId, dto) {
        const pm = await this.patientMedicationService.getPatientMedicationOrFail(patientId, dto.patient_medication_id);
        const schedule = this.normalizeSchedule(dto);
        const entity = this.medicationPlanRepo.create({
            ...dto,
            ...schedule,
            patient_medication_id: pm.patient_medication_id,
            start_date: dto.start_date ? new Date(dto.start_date) : new Date(),
            end_date: dto.end_date ? new Date(dto.end_date) : null,
            condition: dto.condition ?? null,
            quantity_per_dose: dto.quantity_per_dose ?? null,
            expected_at: null,
        });
        return this.medicationPlanRepo.save(entity);
    }
    async listMedicationPlans(patientId) {
        return this.medicationPlanRepo
            .createQueryBuilder('plan')
            .leftJoinAndSelect('plan.patient_medication', 'pm')
            .leftJoinAndSelect('pm.medication', 'med')
            .where('pm.patient_id = :patientId', { patientId })
            .orderBy('plan.created_at', 'DESC')
            .getMany();
    }
    async updateMedicationPlan(patientId, planId, dto) {
        const plan = await this.medicationPlanRepo.findOne({
            where: { plan_id: planId },
        });
        if (!plan)
            throw new common_1.NotFoundException('Medication plan not found');
        await this.patientMedicationService.getPatientMedicationOrFail(patientId, plan.patient_medication_id);
        if (dto.patient_medication_id &&
            dto.patient_medication_id !== plan.patient_medication_id) {
            await this.patientMedicationService.getPatientMedicationOrFail(patientId, dto.patient_medication_id);
            plan.patient_medication_id = dto.patient_medication_id;
        }
        const schedule = this.normalizeSchedule(dto, plan);
        Object.assign(plan, schedule, {
            ...(dto.start_date ? { start_date: new Date(dto.start_date) } : {}),
            ...(dto.end_date ? { end_date: new Date(dto.end_date) } : {}),
            ...(dto.condition !== undefined ? { condition: dto.condition } : {}),
            ...(dto.quantity_per_dose !== undefined
                ? { quantity_per_dose: dto.quantity_per_dose }
                : {}),
        });
        return this.medicationPlanRepo.save(plan);
    }
    async deleteMedicationPlan(patientId, planId) {
        const plan = await this.medicationPlanRepo.findOne({
            where: { plan_id: planId },
        });
        if (!plan)
            throw new common_1.NotFoundException('Medication plan not found');
        await this.patientMedicationService.getPatientMedicationOrFail(patientId, plan.patient_medication_id);
        await this.medicationPlanRepo.delete({ plan_id: planId });
        return { deleted: true };
    }
};
exports.MedicationPlanService = MedicationPlanService;
exports.MedicationPlanService = MedicationPlanService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_plan_entity_1.MedicationPlan)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        patientMedication_service_1.PatientMedicationService])
], MedicationPlanService);
