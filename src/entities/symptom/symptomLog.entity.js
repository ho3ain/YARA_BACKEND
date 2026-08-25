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
exports.SymptomLog = void 0;
const typeorm_1 = require("typeorm");
const symptomPlan_entity_1 = require("./symptomPlan.entity");
const symptomLogItem_entity_1 = require("./symptomLogItem.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const user_entity_1 = require("../auth/user.entity");
let SymptomLog = class SymptomLog {
};
exports.SymptomLog = SymptomLog;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], SymptomLog.prototype, "log_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'plan_id' }),
    __metadata("design:type", String)
], SymptomLog.prototype, "plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_id' }),
    __metadata("design:type", String)
], SymptomLog.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'recorded_by_user_id' }),
    __metadata("design:type", String)
], SymptomLog.prototype, "recorded_by_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], SymptomLog.prototype, "user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], SymptomLog.prototype, "profile_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], SymptomLog.prototype, "logged_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date', name: 'log_day' }),
    __metadata("design:type", String)
], SymptomLog.prototype, "log_day", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true }),
    __metadata("design:type", String)
], SymptomLog.prototype, "timezone", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', nullable: true }),
    __metadata("design:type", Number)
], SymptomLog.prototype, "mood_score", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], SymptomLog.prototype, "note", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'legacy_source' }),
    __metadata("design:type", String)
], SymptomLog.prototype, "legacy_source", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'legacy_source_id' }),
    __metadata("design:type", String)
], SymptomLog.prototype, "legacy_source_id", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], SymptomLog.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => symptomPlan_entity_1.SymptomPlan, (plan) => plan.logs, {
        onDelete: 'RESTRICT',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'plan_id' }),
    __metadata("design:type", symptomPlan_entity_1.SymptomPlan)
], SymptomLog.prototype, "plan", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], SymptomLog.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'recorded_by_user_id' }),
    __metadata("design:type", user_entity_1.User)
], SymptomLog.prototype, "recorded_by", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => symptomLogItem_entity_1.SymptomLogItem, (item) => item.log, {
        cascade: true,
    }),
    __metadata("design:type", Array)
], SymptomLog.prototype, "items", void 0);
exports.SymptomLog = SymptomLog = __decorate([
    (0, typeorm_1.Entity)({ schema: 'symptom', name: 'symptom_logs' }),
    (0, typeorm_1.Index)(['patient_id', 'logged_at']),
    (0, typeorm_1.Index)(['plan_id']),
    (0, typeorm_1.Index)(['recorded_by_user_id'])
    /**
     * One log per (patient, plan, calendar day in patient timezone).
     * Day key is the canonical day bucket so the same patient cannot submit
     * two separate logs for the same plan on the same local day.
     */
    ,
    (0, typeorm_1.Unique)('UQ_symptom_log_patient_plan_day', [
        'patient_id',
        'plan_id',
        'log_day',
    ]),
    (0, typeorm_1.Check)('CHK_symptom_log_mood_range', '"mood_score" IS NULL OR ("mood_score" >= 0 AND "mood_score" <= 10)'),
    (0, typeorm_1.Check)('CHK_symptom_log_day_format', '"log_day" ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\'')
], SymptomLog);
