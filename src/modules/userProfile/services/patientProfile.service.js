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
exports.PatientProfileService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const patient_entity_1 = require("../../../entities/user-profiles/patient.entity");
const profileEvents_service_1 = require("./profileEvents.service");
const profileCompletion_service_1 = require("./profileCompletion.service");
let PatientProfileService = class PatientProfileService {
    constructor(patientRepo, profileEvents, completionService) {
        this.patientRepo = patientRepo;
        this.profileEvents = profileEvents;
        this.completionService = completionService;
    }
    isUniqueViolation(error) {
        return (typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            error.code === '23505');
    }
    async getPatientMe(user_id) {
        const patient = await this.patientRepo.findOne({
            where: { user_id },
        });
        if (!patient) {
            throw new common_1.NotFoundException('Patient profile not found');
        }
        return patient;
    }
    async createSelfPatient(user_id, dto) {
        const existing = await this.patientRepo.findOne({ where: { user_id } });
        if (existing) {
            throw new common_1.ConflictException('Self patient profile already exists');
        }
        const patient = this.patientRepo.create({
            ...dto,
            user_id,
            is_self: true,
            date_of_birth: dto.date_of_birth ? new Date(dto.date_of_birth) : null,
        });
        try {
            return await this.patientRepo.save(patient);
        }
        catch (error) {
            if (this.isUniqueViolation(error)) {
                throw new common_1.ConflictException('Self patient profile already exists');
            }
            throw error;
        }
    }
    async getPatientProfileWithCompletion(user_id) {
        const patient = await this.getPatientMe(user_id);
        const completion = this.completionService.calculate(patient);
        return {
            patient,
            profile_completion: completion,
        };
    }
    async updatePatientMe(user_id, dto) {
        const patient = await this.getPatientMe(user_id);
        const { date_of_birth, ...profileFields } = dto;
        const updateData = {
            ...profileFields,
            ...(date_of_birth ? { date_of_birth: new Date(date_of_birth) } : {}),
        };
        await this.patientRepo.update({ patient_id: patient.patient_id }, updateData);
        this.profileEvents.emitPatientProfileUpdated({
            patient_id: patient.patient_id,
            updated_fields: Object.keys(dto),
            timestamp: new Date(),
        });
        return this.patientRepo.findOne({
            where: { patient_id: patient.patient_id },
        });
    }
};
exports.PatientProfileService = PatientProfileService;
exports.PatientProfileService = PatientProfileService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(patient_entity_1.Patient)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        profileEvents_service_1.ProfileEventsService,
        profileCompletion_service_1.ProfileCompletionService])
], PatientProfileService);
