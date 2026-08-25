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
exports.MedicationIntakeLog = void 0;
const typeorm_1 = require("typeorm");
const medicationIntakeStatus_enum_1 = require("../../modules/medication/utils/medicationIntakeStatus.enum");
const medication_plan_entity_1 = require("./medication-plan.entity");
const patient_medication_entity_1 = require("./patient-medication.entity");
/**
 * Operational source of truth for recorded medication actions.
 * Adherence is a rebuildable projection and must not replace this log.
 */
let MedicationIntakeLog = class MedicationIntakeLog {
};
exports.MedicationIntakeLog = MedicationIntakeLog;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], MedicationIntakeLog.prototype, "log_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_medication_id' }),
    __metadata("design:type", String)
], MedicationIntakeLog.prototype, "patient_medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'medication_plan_id' }),
    __metadata("design:type", String)
], MedicationIntakeLog.prototype, "medication_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', name: 'taken_at', nullable: true }),
    __metadata("design:type", Date)
], MedicationIntakeLog.prototype, "taken_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', name: 'expected_at' }),
    __metadata("design:type", Date)
], MedicationIntakeLog.prototype, "expected_at", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'timestamptz',
        name: 'scheduled_time',
        nullable: true,
    }),
    __metadata("design:type", Date)
], MedicationIntakeLog.prototype, "scheduled_time", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'enum', enum: medicationIntakeStatus_enum_1.MedicationIntakeStatus, name: 'status' }),
    __metadata("design:type", String)
], MedicationIntakeLog.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'double precision',
        name: 'dose_taken',
        nullable: true,
    }),
    __metadata("design:type", Number)
], MedicationIntakeLog.prototype, "dose_taken", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', name: 'note', nullable: true }),
    __metadata("design:type", String)
], MedicationIntakeLog.prototype, "note", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], MedicationIntakeLog.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_medication_entity_1.PatientMedication, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_medication_id' }),
    __metadata("design:type", patient_medication_entity_1.PatientMedication)
], MedicationIntakeLog.prototype, "patient_medication", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_plan_entity_1.MedicationPlan, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'medication_plan_id' }),
    __metadata("design:type", medication_plan_entity_1.MedicationPlan)
], MedicationIntakeLog.prototype, "medication_plan", void 0);
exports.MedicationIntakeLog = MedicationIntakeLog = __decorate([
    (0, typeorm_1.Entity)({ schema: 'medication', name: 'medication_intake_logs' }),
    (0, typeorm_1.Index)(['patient_medication_id']),
    (0, typeorm_1.Index)(['medication_plan_id']),
    (0, typeorm_1.Index)(['taken_at']),
    (0, typeorm_1.Index)(['expected_at']),
    (0, typeorm_1.Index)('UQ_medication_intake_patient_expected', ['patient_medication_id', 'expected_at'], { unique: true })
], MedicationIntakeLog);
