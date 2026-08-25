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
exports.PatientMedication = void 0;
const typeorm_1 = require("typeorm");
const patient_entity_1 = require("../user-profiles/patient.entity");
const medication_entity_1 = require("./medication.entity");
const medical_condition_entity_1 = require("./medical-condition.entity");
let PatientMedication = class PatientMedication {
};
exports.PatientMedication = PatientMedication;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], PatientMedication.prototype, "patient_medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_id' }),
    __metadata("design:type", String)
], PatientMedication.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'medication_id' }),
    __metadata("design:type", String)
], PatientMedication.prototype, "medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true, name: 'custom_name' }),
    __metadata("design:type", String)
], PatientMedication.prototype, "custom_name", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 50, default: 'CATALOG', name: 'condition_state' }),
    __metadata("design:type", String)
], PatientMedication.prototype, "condition_state", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'condition_id' }),
    __metadata("design:type", String)
], PatientMedication.prototype, "condition_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true, name: 'condition_custom' }),
    __metadata("design:type", String)
], PatientMedication.prototype, "condition_custom", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: true, name: 'is_active' }),
    __metadata("design:type", Boolean)
], PatientMedication.prototype, "is_active", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], PatientMedication.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz', name: 'updated_at' }),
    __metadata("design:type", Date)
], PatientMedication.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], PatientMedication.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_entity_1.Medication, { nullable: true, onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'medication_id' }),
    __metadata("design:type", medication_entity_1.Medication)
], PatientMedication.prototype, "medication", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medical_condition_entity_1.MedicalCondition, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'condition_id' }),
    __metadata("design:type", medical_condition_entity_1.MedicalCondition)
], PatientMedication.prototype, "condition", void 0);
exports.PatientMedication = PatientMedication = __decorate([
    (0, typeorm_1.Entity)({ schema: 'medication', name: 'patient_medications' }),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['medication_id']),
    (0, typeorm_1.Index)(['patient_id', 'is_active'])
    // UQ_patient_medications_active needs to be modified or handled carefully.
    // If medication_id is nullable, unique constraint on (patient_id, medication_id) might not work exactly as intended if we want uniqueness for custom_name as well.
    // But for now, we'll keep the DB schema updates simple and follow the plan.
    ,
    (0, typeorm_1.Index)('UQ_patient_medications_active', ['patient_id', 'medication_id'], {
        unique: true,
        where: '"is_active" = true AND "medication_id" IS NOT NULL',
    })
], PatientMedication);
