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
exports.PatientAccessService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const patient_caregiver_entity_1 = require("../../../entities/user-profiles/patient-caregiver.entity");
const patient_entity_1 = require("../../../entities/user-profiles/patient.entity");
const caregiver_entity_1 = require("../../../entities/user-profiles/caregiver.entity");
const caregiver_permission_enum_1 = require("../enums/caregiver-permission.enum");
let PatientAccessService = class PatientAccessService {
    constructor(relationRepo, patientRepo, caregiverRepo) {
        this.relationRepo = relationRepo;
        this.patientRepo = patientRepo;
        this.caregiverRepo = caregiverRepo;
    }
    /**
     * Resolves the Patient/Health Subject independently from the authenticated
     * actor. Without an explicit patient ID, the actor's linked self Patient is
     * selected. A different Patient requires an active caregiver relationship.
     */
    async resolvePatientForActor(actor, requestedPatientId, requiredPermission) {
        if (!requestedPatientId) {
            const selfPatient = await this.patientRepo.findOne({
                where: { user_id: actor.user_id },
            });
            if (!selfPatient) {
                throw new common_1.NotFoundException('Self patient profile not found');
            }
            return selfPatient;
        }
        const patient = await this.patientRepo.findOne({
            where: { patient_id: requestedPatientId },
        });
        if (!patient)
            throw new common_1.NotFoundException('Patient not found');
        if (patient.user_id === actor.user_id)
            return patient;
        const caregiver = await this.caregiverRepo.findOne({
            where: { user_id: actor.user_id },
        });
        if (!caregiver) {
            throw new common_1.ForbiddenException('Actor has no access to this patient');
        }
        const relationship = await this.ensureCaregiverLinked(patient.patient_id, caregiver.caregiver_id);
        if (requiredPermission) {
            this.assertPermission(relationship, requiredPermission);
        }
        return patient;
    }
    async resolvePatientIdForActor(actor, requestedPatientId, requiredPermission) {
        const patient = await this.resolvePatientForActor(actor, requestedPatientId, requiredPermission);
        return patient.patient_id;
    }
    assertPermission(relationship, permission) {
        const permissions = (relationship.permissions ?? [])
            .map(caregiver_permission_enum_1.normalizeCaregiverPermission)
            .filter((value) => value !== null);
        if (!permissions.includes(permission)) {
            throw new common_1.ForbiddenException(`Missing permission: ${permission}`);
        }
    }
    async ensureCaregiverPermission(patient_id, caregiver_id, permission) {
        const relation = await this.relationRepo.findOne({
            where: {
                patient_id,
                caregiver_id,
                deleted_at: (0, typeorm_2.IsNull)(),
            },
        });
        if (!relation) {
            throw new common_1.ForbiddenException('Caregiver does not have access');
        }
        this.assertPermission(relation, permission);
        return true;
    }
    async ensureCaregiverLinked(patient_id, caregiver_id) {
        const relation = await this.relationRepo.findOne({
            where: {
                patient_id,
                caregiver_id,
                deleted_at: (0, typeorm_2.IsNull)(),
            },
        });
        if (!relation) {
            throw new common_1.ForbiddenException('Caregiver not linked to patient');
        }
        return relation;
    }
};
exports.PatientAccessService = PatientAccessService;
exports.PatientAccessService = PatientAccessService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(patient_caregiver_entity_1.PatientCaregiver)),
    __param(1, (0, typeorm_1.InjectRepository)(patient_entity_1.Patient)),
    __param(2, (0, typeorm_1.InjectRepository)(caregiver_entity_1.Caregiver)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository])
], PatientAccessService);
