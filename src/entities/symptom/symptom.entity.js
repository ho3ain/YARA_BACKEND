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
exports.Symptom = void 0;
const typeorm_1 = require("typeorm");
const symptomCategory_entity_1 = require("./symptomCategory.entity");
const symptomAlias_entity_1 = require("./symptomAlias.entity");
let Symptom = class Symptom {
};
exports.Symptom = Symptom;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], Symptom.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)(),
    __metadata("design:type", String)
], Symptom.prototype, "name", void 0);
__decorate([
    (0, typeorm_1.Column)({ nullable: true }),
    __metadata("design:type", String)
], Symptom.prototype, "medical_code", void 0);
__decorate([
    (0, typeorm_1.Column)({ nullable: true }),
    __metadata("design:type", String)
], Symptom.prototype, "description", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => symptomCategory_entity_1.SymptomCategory, (category) => category.symptoms),
    __metadata("design:type", symptomCategory_entity_1.SymptomCategory)
], Symptom.prototype, "category", void 0);
__decorate([
    (0, typeorm_1.Column)({ default: false }),
    __metadata("design:type", Boolean)
], Symptom.prototype, "is_custom", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => symptomAlias_entity_1.SymptomAlias, (alias) => alias.symptom),
    __metadata("design:type", Array)
], Symptom.prototype, "aliases", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], Symptom.prototype, "created_at", void 0);
exports.Symptom = Symptom = __decorate([
    (0, typeorm_1.Entity)('symptoms'),
    (0, typeorm_1.Index)(['name'], { unique: true })
], Symptom);
