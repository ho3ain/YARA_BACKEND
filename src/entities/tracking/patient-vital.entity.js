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
exports.PatientVital = void 0;
const typeorm_1 = require("typeorm");
const patient_entity_1 = require("../user-profiles/patient.entity");
/**
 * @deprecated MeasurementRecord/MeasurementRecordComponent are canonical.
 * Retained only for non-destructive PatientVital backfill.
 * Mapping: vital_type→MeasurementDefinition.slug, value→component value,
 * unit→entered unit, recorded_at→recorded_at, vital_id→legacy_source_id.
 */
let PatientVital = class PatientVital {
};
exports.PatientVital = PatientVital;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], PatientVital.prototype, "vital_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_id' }),
    __metadata("design:type", String)
], PatientVital.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, name: 'vital_type' }),
    __metadata("design:type", String)
], PatientVital.prototype, "vital_type", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, name: 'value' }),
    __metadata("design:type", String)
], PatientVital.prototype, "value", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 50, nullable: true, name: 'unit' }),
    __metadata("design:type", String)
], PatientVital.prototype, "unit", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', default: () => 'now()', name: 'recorded_at' }),
    __metadata("design:type", Date)
], PatientVital.prototype, "recorded_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], PatientVital.prototype, "patient", void 0);
exports.PatientVital = PatientVital = __decorate([
    (0, typeorm_1.Entity)({ schema: 'tracking', name: 'patient_vitals' }),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['recorded_at'])
], PatientVital);
