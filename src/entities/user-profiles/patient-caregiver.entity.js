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
exports.PatientCaregiver = void 0;
const typeorm_1 = require("typeorm");
const patient_entity_1 = require("./patient.entity");
const caregiver_entity_1 = require("./caregiver.entity");
/**
 * Canonical Patient–Caregiver authorization relationship.
 * Future consent, verification, and authorization evidence must attach to
 * this relationship boundary rather than creating a parallel access model.
 */
let PatientCaregiver = class PatientCaregiver {
};
exports.PatientCaregiver = PatientCaregiver;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', name: 'patient_id' }),
    __metadata("design:type", String)
], PatientCaregiver.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', name: 'caregiver_id' }),
    __metadata("design:type", String)
], PatientCaregiver.prototype, "caregiver_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', array: true, nullable: true }),
    __metadata("design:type", Array)
], PatientCaregiver.prototype, "permissions", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], PatientCaregiver.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.DeleteDateColumn)({ name: 'deleted_at', nullable: true }),
    __metadata("design:type", Date)
], PatientCaregiver.prototype, "deleted_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], PatientCaregiver.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => caregiver_entity_1.Caregiver, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'caregiver_id' }),
    __metadata("design:type", caregiver_entity_1.Caregiver)
], PatientCaregiver.prototype, "caregiver", void 0);
exports.PatientCaregiver = PatientCaregiver = __decorate([
    (0, typeorm_1.Entity)({ schema: 'user_profiles', name: 'patient_caregivers' })
], PatientCaregiver);
