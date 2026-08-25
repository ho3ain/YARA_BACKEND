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
exports.SymptomPlanItem = void 0;
const typeorm_1 = require("typeorm");
const symptomPlan_entity_1 = require("./symptomPlan.entity");
const symptom_entity_1 = require("./symptom.entity");
let SymptomPlanItem = class SymptomPlanItem {
};
exports.SymptomPlanItem = SymptomPlanItem;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], SymptomPlanItem.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'plan_id' }),
    __metadata("design:type", String)
], SymptomPlanItem.prototype, "plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'symptom_id' }),
    __metadata("design:type", String)
], SymptomPlanItem.prototype, "symptom_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', nullable: true }),
    __metadata("design:type", Number)
], SymptomPlanItem.prototype, "baseline", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => symptomPlan_entity_1.SymptomPlan, (plan) => plan.items, {
        onDelete: 'CASCADE',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'plan_id' }),
    __metadata("design:type", symptomPlan_entity_1.SymptomPlan)
], SymptomPlanItem.prototype, "plan", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => symptom_entity_1.Symptom, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'symptom_id' }),
    __metadata("design:type", symptom_entity_1.Symptom)
], SymptomPlanItem.prototype, "symptom", void 0);
exports.SymptomPlanItem = SymptomPlanItem = __decorate([
    (0, typeorm_1.Entity)({ schema: 'symptom', name: 'symptom_plan_items' }),
    (0, typeorm_1.Index)(['plan_id', 'symptom_id'], { unique: true }),
    (0, typeorm_1.Check)('CHK_symptom_plan_item_baseline_range', '"baseline" IS NULL OR ("baseline" >= 0 AND "baseline" <= 10)')
], SymptomPlanItem);
