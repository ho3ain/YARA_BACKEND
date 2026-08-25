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
exports.MeasurementRecord = void 0;
const typeorm_1 = require("typeorm");
const measurement_source_enum_1 = require("../../modules/measurement/enums/measurement-source.enum");
const user_entity_1 = require("../auth/user.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const measurement_definition_entity_1 = require("./measurement-definition.entity");
const measurement_plan_entity_1 = require("./measurement-plan.entity");
const measurement_record_component_entity_1 = require("./measurement-record-component.entity");
const measurement_unit_entity_1 = require("./measurement-unit.entity");
let MeasurementRecord = class MeasurementRecord {
};
exports.MeasurementRecord = MeasurementRecord;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "measurement_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "measurement_definition_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "recorded_by_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "owner_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "recipient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MeasurementRecord.prototype, "recorded_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'enum', enum: measurement_source_enum_1.MeasurementSource }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "source", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 20 }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "entered_unit_code", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 20 }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "normalized_unit_code", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "note", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 50, nullable: true }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "legacy_source", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementRecord.prototype, "legacy_source_id", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MeasurementRecord.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => measurement_plan_entity_1.MeasurementPlan, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'measurement_plan_id' }),
    __metadata("design:type", measurement_plan_entity_1.MeasurementPlan)
], MeasurementRecord.prototype, "measurement_plan", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => measurement_definition_entity_1.MeasurementDefinition, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'measurement_definition_id' }),
    __metadata("design:type", measurement_definition_entity_1.MeasurementDefinition)
], MeasurementRecord.prototype, "measurement_definition", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { nullable: true, onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], MeasurementRecord.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'recorded_by_user_id' }),
    __metadata("design:type", user_entity_1.User)
], MeasurementRecord.prototype, "recorded_by", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => measurement_unit_entity_1.MeasurementUnit, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({
        name: 'entered_unit_code',
        referencedColumnName: 'code',
    }),
    __metadata("design:type", measurement_unit_entity_1.MeasurementUnit)
], MeasurementRecord.prototype, "entered_unit", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => measurement_unit_entity_1.MeasurementUnit, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({
        name: 'normalized_unit_code',
        referencedColumnName: 'code',
    }),
    __metadata("design:type", measurement_unit_entity_1.MeasurementUnit)
], MeasurementRecord.prototype, "normalized_unit", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => measurement_record_component_entity_1.MeasurementRecordComponent, (component) => component.record),
    __metadata("design:type", Array)
], MeasurementRecord.prototype, "components", void 0);
exports.MeasurementRecord = MeasurementRecord = __decorate([
    (0, typeorm_1.Entity)({ schema: 'measurement', name: 'records' }),
    (0, typeorm_1.Index)(['patient_id', 'recorded_at']),
    (0, typeorm_1.Index)(['recorded_by_user_id']),
    (0, typeorm_1.Index)(['measurement_definition_id']),
    (0, typeorm_1.Index)(['measurement_plan_id']),
    (0, typeorm_1.Index)('UQ_measurement_record_legacy_source', ['legacy_source', 'legacy_source_id'], {
        unique: true,
        where: '"legacy_source_id" IS NOT NULL',
    })
], MeasurementRecord);
