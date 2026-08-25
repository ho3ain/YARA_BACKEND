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
exports.MedicationAdherenceAccessService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
let MedicationAdherenceAccessService = class MedicationAdherenceAccessService {
    constructor(patientMedicationRepo, patientAccess) {
        this.patientMedicationRepo = patientMedicationRepo;
        this.patientAccess = patientAccess;
    }
    async ensureReadAccess(actor, patientMedicationId) {
        const patientMedication = await this.patientMedicationRepo.findOne({
            where: { patient_medication_id: patientMedicationId },
            select: ['patient_medication_id', 'patient_id'],
        });
        if (!patientMedication) {
            throw new common_1.NotFoundException('Patient medication not found');
        }
        await this.patientAccess.resolvePatientForActor(actor, patientMedication.patient_id, caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS);
        return patientMedication;
    }
};
exports.MedicationAdherenceAccessService = MedicationAdherenceAccessService;
exports.MedicationAdherenceAccessService = MedicationAdherenceAccessService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(patient_medication_entity_1.PatientMedication)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        patientAccess_service_1.PatientAccessService])
], MedicationAdherenceAccessService);
