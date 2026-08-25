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
Object.defineProperty(exports, "__esModule", { value: true });
exports.PatientCaregiverAuditLog = void 0;
const typeorm_1 = require("typeorm");
const user_entity_1 = require("../auth/user.entity");
const caregiver_entity_1 = require("./caregiver.entity");
const patient_entity_1 = require("./patient.entity");
let PatientCaregiverAuditLog = class PatientCaregiverAuditLog {
};
exports.PatientCaregiverAuditLog = PatientCaregiverAuditLog;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], PatientCaregiverAuditLog.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], PatientCaregiverAuditLog.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], PatientCaregiverAuditLog.prototype, "caregiver_id", void 0);
__decorate([
    (0, typeorm_1.Column)(),
    __metadata("design:type", String)
], PatientCaregiverAuditLog.prototype, "action", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], PatientCaregiverAuditLog.prototype, "performed_by", void 0);
__decorate([
    (0, typeorm_1.Column)('text', { array: true, nullable: true }),
    __metadata("design:type", Array)
], PatientCaregiverAuditLog.prototype, "old_permissions", void 0);
__decorate([
    (0, typeorm_1.Column)('text', { array: true, nullable: true }),
    __metadata("design:type", Array)
], PatientCaregiverAuditLog.prototype, "new_permissions", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], PatientCaregiverAuditLog.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], PatientCaregiverAuditLog.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => caregiver_entity_1.Caregiver, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'caregiver_id' }),
    __metadata("design:type", caregiver_entity_1.Caregiver)
], PatientCaregiverAuditLog.prototype, "caregiver", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'performed_by' }),
    __metadata("design:type", user_entity_1.User)
], PatientCaregiverAuditLog.prototype, "actor", void 0);
exports.PatientCaregiverAuditLog = PatientCaregiverAuditLog = __decorate([
    (0, typeorm_1.Entity)({ schema: 'user_profiles', name: 'patient_caregiver_audit_logs' }),
    (0, typeorm_1.Index)(['patient_id', 'created_at']),
    (0, typeorm_1.Index)(['caregiver_id']),
    (0, typeorm_1.Index)(['performed_by'])
], PatientCaregiverAuditLog);
