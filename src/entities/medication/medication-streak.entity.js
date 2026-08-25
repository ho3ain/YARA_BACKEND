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
exports.MedicationStreak = void 0;
const typeorm_1 = require("typeorm");
const patient_medication_entity_1 = require("./patient-medication.entity");
let MedicationStreak = class MedicationStreak {
};
exports.MedicationStreak = MedicationStreak;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], MedicationStreak.prototype, "streak_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], MedicationStreak.prototype, "patient_medication_id", void 0);
__decorate([
    (0, typeorm_1.OneToOne)(() => patient_medication_entity_1.PatientMedication, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_medication_id' }),
    __metadata("design:type", patient_medication_entity_1.PatientMedication)
], MedicationStreak.prototype, "patientMedication", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], MedicationStreak.prototype, "current_streak", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], MedicationStreak.prototype, "longest_streak", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date', nullable: true }),
    __metadata("design:type", Date)
], MedicationStreak.prototype, "last_taken_date", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MedicationStreak.prototype, "updated_at", void 0);
exports.MedicationStreak = MedicationStreak = __decorate([
    (0, typeorm_1.Entity)({
        schema: 'medication',
        name: 'medication_streak',
    }),
    (0, typeorm_1.Index)(['patient_medication_id'], { unique: true })
], MedicationStreak);
