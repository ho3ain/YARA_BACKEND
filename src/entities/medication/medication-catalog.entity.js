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
exports.MedicationCatalog = void 0;
const typeorm_1 = require("typeorm");
const medication_category_entity_1 = require("./medication-category.entity");
/**
 * @deprecated `Medication` is the canonical catalog. This entity/table is kept
 * temporarily for non-destructive legacy backfill and must not gain new runtime
 * consumers.
 */
let MedicationCatalog = class MedicationCatalog {
};
exports.MedicationCatalog = MedicationCatalog;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], MedicationCatalog.prototype, "medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255 }),
    __metadata("design:type", String)
], MedicationCatalog.prototype, "name", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", String)
], MedicationCatalog.prototype, "generic_name", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true }),
    __metadata("design:type", String)
], MedicationCatalog.prototype, "strength", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true }),
    __metadata("design:type", String)
], MedicationCatalog.prototype, "form", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], MedicationCatalog.prototype, "category_id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_category_entity_1.MedicationCategory, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'category_id' }),
    __metadata("design:type", medication_category_entity_1.MedicationCategory)
], MedicationCatalog.prototype, "category", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], MedicationCatalog.prototype, "created_at", void 0);
exports.MedicationCatalog = MedicationCatalog = __decorate([
    (0, typeorm_1.Entity)({ schema: 'medication', name: 'medication_catalog' }),
    (0, typeorm_1.Index)(['name']),
    (0, typeorm_1.Index)(['category_id'])
], MedicationCatalog);
