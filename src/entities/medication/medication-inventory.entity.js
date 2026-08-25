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
exports.MedicationInventory = void 0;
const typeorm_1 = require("typeorm");
const patient_medication_entity_1 = require("./patient-medication.entity");
let MedicationInventory = class MedicationInventory {
};
exports.MedicationInventory = MedicationInventory;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], MedicationInventory.prototype, "inventory_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', unique: true }),
    __metadata("design:type", String)
], MedicationInventory.prototype, "patient_medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'integer' }),
    __metadata("design:type", Number)
], MedicationInventory.prototype, "initial_count", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'integer', default: 0 }),
    __metadata("design:type", Number)
], MedicationInventory.prototype, "remaining_count", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'integer', default: 5 }),
    __metadata("design:type", Number)
], MedicationInventory.prototype, "refill_threshold", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'timestamptz',
        nullable: true,
    }),
    __metadata("design:type", Date)
], MedicationInventory.prototype, "depletion_estimated_at", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'timestamptz',
        nullable: true,
    }),
    __metadata("design:type", Date)
], MedicationInventory.prototype, "last_updated_count", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'timestamptz',
        nullable: true,
    }),
    __metadata("design:type", Date)
], MedicationInventory.prototype, "last_taken_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: false }),
    __metadata("design:type", Boolean)
], MedicationInventory.prototype, "refill_in_progress", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MedicationInventory.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MedicationInventory.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_medication_entity_1.PatientMedication, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_medication_id' }),
    __metadata("design:type", patient_medication_entity_1.PatientMedication)
], MedicationInventory.prototype, "patient_medication", void 0);
exports.MedicationInventory = MedicationInventory = __decorate([
    (0, typeorm_1.Entity)({ schema: 'medication', name: 'medication_inventory' }),
    (0, typeorm_1.Index)(['patient_medication_id']),
    (0, typeorm_1.Check)('CHK_medication_inventory_initial_positive', '"initial_count" >= 1'),
    (0, typeorm_1.Check)('CHK_medication_inventory_remaining_range', '"remaining_count" >= 0 AND "remaining_count" <= "initial_count"'),
    (0, typeorm_1.Check)('CHK_medication_inventory_threshold_range', '"refill_threshold" >= 0 AND "refill_threshold" <= "initial_count"')
], MedicationInventory);
