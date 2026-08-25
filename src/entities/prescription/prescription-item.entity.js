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
exports.PrescriptionItem = void 0;
const typeorm_1 = require("typeorm");
const prescription_entity_1 = require("./prescription.entity");
const medication_entity_1 = require("../medication/medication.entity");
/**
 * PrescriptionItem.
 *
 * PRE-008: Quantity invariants are enforced at DTO, service, and DB.
 *
 * Invariants:
 *   - quantity > 0
 *   - filled_quantity >= 0
 *   - filled_quantity <= quantity
 *   - is_filled ⇒ filled_quantity = quantity
 *   - remaining = quantity - filled_quantity
 */
let PrescriptionItem = class PrescriptionItem {
};
exports.PrescriptionItem = PrescriptionItem;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid', {
        name: 'prescription_item_id',
    }),
    __metadata("design:type", String)
], PrescriptionItem.prototype, "prescription_item_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'prescription_id' }),
    __metadata("design:type", String)
], PrescriptionItem.prototype, "prescription_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'medication_id' }),
    __metadata("design:type", String)
], PrescriptionItem.prototype, "medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 255,
        nullable: true,
        name: 'custom_name',
    }),
    __metadata("design:type", String)
], PrescriptionItem.prototype, "custom_name", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'integer',
        name: 'quantity',
    }),
    __metadata("design:type", Number)
], PrescriptionItem.prototype, "quantity", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 100,
        nullable: true,
        name: 'dosage',
    }),
    __metadata("design:type", String)
], PrescriptionItem.prototype, "dosage", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 100,
        nullable: true,
        name: 'duration',
    }),
    __metadata("design:type", String)
], PrescriptionItem.prototype, "duration", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'text',
        nullable: true,
        name: 'instructions',
    }),
    __metadata("design:type", String)
], PrescriptionItem.prototype, "instructions", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'boolean',
        default: false,
        name: 'is_filled',
    }),
    __metadata("design:type", Boolean)
], PrescriptionItem.prototype, "is_filled", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'integer',
        default: 0,
        name: 'filled_quantity',
    }),
    __metadata("design:type", Number)
], PrescriptionItem.prototype, "filled_quantity", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({
        type: 'timestamptz',
        name: 'created_at',
    }),
    __metadata("design:type", Date)
], PrescriptionItem.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({
        type: 'timestamptz',
        name: 'updated_at',
    }),
    __metadata("design:type", Date)
], PrescriptionItem.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => prescription_entity_1.Prescription, (prescription) => prescription.items, {
        onDelete: 'CASCADE',
    }),
    (0, typeorm_1.JoinColumn)({
        name: 'prescription_id',
        referencedColumnName: 'prescription_id',
    }),
    __metadata("design:type", prescription_entity_1.Prescription)
], PrescriptionItem.prototype, "prescription", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_entity_1.Medication, {
        onDelete: 'RESTRICT',
    }),
    (0, typeorm_1.JoinColumn)({
        name: 'medication_id',
        referencedColumnName: 'medication_id',
    }),
    __metadata("design:type", medication_entity_1.Medication)
], PrescriptionItem.prototype, "medication", void 0);
exports.PrescriptionItem = PrescriptionItem = __decorate([
    (0, typeorm_1.Entity)({ schema: 'prescription', name: 'prescription_items' }),
    (0, typeorm_1.Index)(['prescription_id']),
    (0, typeorm_1.Index)(['medication_id']),
    (0, typeorm_1.Check)('CHK_prescription_item_quantity_positive', '"quantity" > 0'),
    (0, typeorm_1.Check)('CHK_prescription_item_filled_nonneg', '"filled_quantity" >= 0'),
    (0, typeorm_1.Check)('CHK_prescription_item_filled_le_quantity', '"filled_quantity" <= "quantity"'),
    (0, typeorm_1.Check)('CHK_prescription_item_is_filled_consistent', '("is_filled" = false) OR ("filled_quantity" = "quantity")')
], PrescriptionItem);
