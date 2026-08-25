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
exports.DrugInteraction = exports.DrugInteractionSeverity = void 0;
const typeorm_1 = require("typeorm");
const medication_entity_1 = require("./medication.entity");
var DrugInteractionSeverity;
(function (DrugInteractionSeverity) {
    DrugInteractionSeverity["LOW"] = "LOW";
    DrugInteractionSeverity["MODERATE"] = "MODERATE";
    DrugInteractionSeverity["HIGH"] = "HIGH";
})(DrugInteractionSeverity || (exports.DrugInteractionSeverity = DrugInteractionSeverity = {}));
let DrugInteraction = class DrugInteraction {
};
exports.DrugInteraction = DrugInteraction;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], DrugInteraction.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid'),
    __metadata("design:type", String)
], DrugInteraction.prototype, "medication_a_id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid'),
    __metadata("design:type", String)
], DrugInteraction.prototype, "medication_b_id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_entity_1.Medication, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'medication_a_id' }),
    __metadata("design:type", medication_entity_1.Medication)
], DrugInteraction.prototype, "medication_a", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_entity_1.Medication, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'medication_b_id' }),
    __metadata("design:type", medication_entity_1.Medication)
], DrugInteraction.prototype, "medication_b", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: DrugInteractionSeverity,
    }),
    __metadata("design:type", String)
], DrugInteraction.prototype, "severity", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], DrugInteraction.prototype, "description", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], DrugInteraction.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)(),
    __metadata("design:type", Date)
], DrugInteraction.prototype, "updated_at", void 0);
exports.DrugInteraction = DrugInteraction = __decorate([
    (0, typeorm_1.Entity)('drug_interactions'),
    (0, typeorm_1.Index)('UQ_drug_interactions_canonical_pair', ['medication_a_id', 'medication_b_id'], { unique: true }),
    (0, typeorm_1.Check)('CHK_drug_interactions_canonical_order', '"medication_a_id" < "medication_b_id"')
], DrugInteraction);
