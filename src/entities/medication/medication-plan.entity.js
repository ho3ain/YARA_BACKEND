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
exports.MedicationPlan = void 0;
const typeorm_1 = require("typeorm");
const medication_plan_schedule_contract_1 = require("../../modules/medication/contracts/medication-plan-schedule.contract");
const patient_medication_entity_1 = require("./patient-medication.entity");
/** Canonical recurring schedule definition; not a dose occurrence. */
let MedicationPlan = class MedicationPlan {
};
exports.MedicationPlan = MedicationPlan;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], MedicationPlan.prototype, "plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_medication_id' }),
    __metadata("design:type", String)
], MedicationPlan.prototype, "patient_medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date', name: 'start_date' }),
    __metadata("design:type", Date)
], MedicationPlan.prototype, "start_date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date', nullable: true, name: 'end_date' }),
    __metadata("design:type", Date)
], MedicationPlan.prototype, "end_date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 50, name: 'plan_type' }),
    __metadata("design:type", String)
], MedicationPlan.prototype, "plan_type", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'integer', nullable: true, name: 'frequency_count' }),
    __metadata("design:type", Number)
], MedicationPlan.prototype, "frequency_count", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 50,
        nullable: true,
        name: 'frequency_unit',
    }),
    __metadata("design:type", String)
], MedicationPlan.prototype, "frequency_unit", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 3,
        array: true,
        nullable: true,
        name: 'specific_days',
    }),
    __metadata("design:type", Array)
], MedicationPlan.prototype, "specific_days", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'time without time zone',
        array: true,
        nullable: true,
        name: 'time_of_day',
    }),
    __metadata("design:type", Array)
], MedicationPlan.prototype, "time_of_day", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'integer', nullable: true, name: 'cycle_on_days' }),
    __metadata("design:type", Number)
], MedicationPlan.prototype, "cycle_on_days", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'integer', nullable: true, name: 'cycle_off_days' }),
    __metadata("design:type", Number)
], MedicationPlan.prototype, "cycle_off_days", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true, name: 'condition' }),
    __metadata("design:type", String)
], MedicationPlan.prototype, "condition", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 50,
        nullable: true,
        name: 'quantity_per_dose',
    }),
    __metadata("design:type", String)
], MedicationPlan.prototype, "quantity_per_dose", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true, name: 'expected_at' }),
    __metadata("design:type", Date)
], MedicationPlan.prototype, "expected_at", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], MedicationPlan.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz', name: 'updated_at' }),
    __metadata("design:type", Date)
], MedicationPlan.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_medication_entity_1.PatientMedication, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_medication_id' }),
    __metadata("design:type", patient_medication_entity_1.PatientMedication)
], MedicationPlan.prototype, "patient_medication", void 0);
exports.MedicationPlan = MedicationPlan = __decorate([
    (0, typeorm_1.Entity)({ schema: 'medication', name: 'medication_plans' }),
    (0, typeorm_1.Index)(['patient_medication_id']),
    (0, typeorm_1.Check)('CHK_medication_plan_cycle_on_days', '"cycle_on_days" IS NULL OR "cycle_on_days" > 0'),
    (0, typeorm_1.Check)('CHK_medication_plan_cycle_off_days', '"cycle_off_days" IS NULL OR "cycle_off_days" > 0')
], MedicationPlan);
