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
exports.Medication = void 0;
const typeorm_1 = require("typeorm");
const medication_category_entity_1 = require("./medication-category.entity");
/** Canonical shared medication catalog entity. */
let Medication = class Medication {
};
exports.Medication = Medication;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], Medication.prototype, "medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, name: 'name' }),
    __metadata("design:type", String)
], Medication.prototype, "name", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 255,
        nullable: true,
        name: 'generic_name',
    }),
    __metadata("design:type", String)
], Medication.prototype, "generic_name", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true, name: 'description' }),
    __metadata("design:type", String)
], Medication.prototype, "description", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true, name: 'brand_name' }),
    __metadata("design:type", String)
], Medication.prototype, "brand_name", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 255,
        nullable: true,
        name: 'manufacturer',
    }),
    __metadata("design:type", String)
], Medication.prototype, "manufacturer", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true, name: 'dosage_form' }),
    __metadata("design:type", String)
], Medication.prototype, "dosage_form", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true, name: 'strength' }),
    __metadata("design:type", String)
], Medication.prototype, "strength", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true, name: 'image_url' }),
    __metadata("design:type", String)
], Medication.prototype, "image_url", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', array: true, nullable: true, name: 'warnings' }),
    __metadata("design:type", Array)
], Medication.prototype, "warnings", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true, name: 'category' }),
    __metadata("design:type", String)
], Medication.prototype, "category", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'category_id' }),
    __metadata("design:type", String)
], Medication.prototype, "category_id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_category_entity_1.MedicationCategory, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'category_id' }),
    __metadata("design:type", medication_category_entity_1.MedicationCategory)
], Medication.prototype, "category_ref", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], Medication.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz', name: 'updated_at' }),
    __metadata("design:type", Date)
], Medication.prototype, "updated_at", void 0);
exports.Medication = Medication = __decorate([
    (0, typeorm_1.Entity)({ schema: 'medication', name: 'medications' }),
    (0, typeorm_1.Index)(['name']),
    (0, typeorm_1.Index)(['generic_name']),
    (0, typeorm_1.Index)(['brand_name']),
    (0, typeorm_1.Index)(['dosage_form']),
    (0, typeorm_1.Index)(['strength']),
    (0, typeorm_1.Index)(['category_id'])
], Medication);
