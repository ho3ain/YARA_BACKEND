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
exports.MedicationAdherence = void 0;
const typeorm_1 = require("typeorm");
const adherence_status_enum_1 = require("../../modules/medication-adherence/enums/adherence-status.enum");
const medication_plan_entity_1 = require("./medication-plan.entity");
const patient_medication_entity_1 = require("./patient-medication.entity");
/** Canonical expected dose occurrence and adherence projection. */
let MedicationAdherence = class MedicationAdherence {
};
exports.MedicationAdherence = MedicationAdherence;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], MedicationAdherence.prototype, "adherence_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], MedicationAdherence.prototype, "patient_medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], MedicationAdherence.prototype, "medication_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MedicationAdherence.prototype, "expected_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], MedicationAdherence.prototype, "taken_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'enum', enum: adherence_status_enum_1.AdherenceStatus }),
    __metadata("design:type", String)
], MedicationAdherence.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], MedicationAdherence.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_medication_entity_1.PatientMedication, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_medication_id' }),
    __metadata("design:type", patient_medication_entity_1.PatientMedication)
], MedicationAdherence.prototype, "patient_medication", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_plan_entity_1.MedicationPlan, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'medication_plan_id' }),
    __metadata("design:type", medication_plan_entity_1.MedicationPlan)
], MedicationAdherence.prototype, "medication_plan", void 0);
exports.MedicationAdherence = MedicationAdherence = __decorate([
    (0, typeorm_1.Entity)({ schema: 'medication', name: 'medication_adherence' }),
    (0, typeorm_1.Index)(['patient_medication_id']),
    (0, typeorm_1.Index)(['medication_plan_id']),
    (0, typeorm_1.Index)(['expected_at']),
    (0, typeorm_1.Index)('UQ_adherence_patient_expected', ['patient_medication_id', 'expected_at'], { unique: true })
], MedicationAdherence);
