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
exports.MeasurementPlan = void 0;
const typeorm_1 = require("typeorm");
const measurement_frequency_type_enum_1 = require("../../modules/measurement/enums/measurement-frequency-type.enum");
const measurement_plan_status_enum_1 = require("../../modules/measurement/enums/measurement-plan-status.enum");
const user_entity_1 = require("../auth/user.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const measurement_definition_entity_1 = require("./measurement-definition.entity");
const measurement_unit_entity_1 = require("./measurement-unit.entity");
let MeasurementPlan = class MeasurementPlan {
};
exports.MeasurementPlan = MeasurementPlan;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "created_by_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "owner_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "recipient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "measurement_definition_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'enum', enum: measurement_frequency_type_enum_1.MeasurementFrequencyType }),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "frequency_type", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', nullable: true }),
    __metadata("design:type", Number)
], MeasurementPlan.prototype, "every_x_days", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', array: true, nullable: true }),
    __metadata("design:type", Array)
], MeasurementPlan.prototype, "week_days", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', array: true, nullable: true }),
    __metadata("design:type", Array)
], MeasurementPlan.prototype, "times_of_day", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 20 }),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "selected_unit_code", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], MeasurementPlan.prototype, "target_config", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: true }),
    __metadata("design:type", Boolean)
], MeasurementPlan.prototype, "reminder_enabled", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: measurement_plan_status_enum_1.MeasurementPlanStatus,
        default: measurement_plan_status_enum_1.MeasurementPlanStatus.ACTIVE,
    }),
    __metadata("design:type", String)
], MeasurementPlan.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MeasurementPlan.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MeasurementPlan.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'created_by_user_id' }),
    __metadata("design:type", user_entity_1.User)
], MeasurementPlan.prototype, "created_by", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { nullable: true, onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], MeasurementPlan.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => measurement_definition_entity_1.MeasurementDefinition, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'measurement_definition_id' }),
    __metadata("design:type", measurement_definition_entity_1.MeasurementDefinition)
], MeasurementPlan.prototype, "measurement_definition", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => measurement_unit_entity_1.MeasurementUnit, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({
        name: 'selected_unit_code',
        referencedColumnName: 'code',
    }),
    __metadata("design:type", measurement_unit_entity_1.MeasurementUnit)
], MeasurementPlan.prototype, "selected_unit", void 0);
exports.MeasurementPlan = MeasurementPlan = __decorate([
    (0, typeorm_1.Entity)({ schema: 'measurement', name: 'plans' }),
    (0, typeorm_1.Index)(['created_by_user_id']),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['owner_user_id']),
    (0, typeorm_1.Index)(['recipient_id']),
    (0, typeorm_1.Index)(['status']),
    (0, typeorm_1.Index)(['measurement_definition_id'])
], MeasurementPlan);
