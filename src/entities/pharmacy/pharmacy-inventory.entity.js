"use strict";
// src/entities/pharmacy/pharmacy-inventory.entity.ts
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
exports.PharmacyInventory = void 0;
const typeorm_1 = require("typeorm");
const medication_entity_1 = require("../medication/medication.entity");
const pharmacy_entity_1 = require("./pharmacy.entity");
const pharmacy_branch_entity_1 = require("./pharmacy-branch.entity");
/**
 * PharmacyInventory.
 *
 * PHA-003: Each row is scoped to a Pharmacy (and optionally a Branch).
 * Cross-pharmacy inventory access is impossible by construction
 * because the `pharmacy_id` FK is required.
 *
 * PHA-004: Inventory invariants are enforced at the DB layer via
 * CHECK constraints AND at the application layer.
 *
 * Canonical invariants:
 *   - total_stock >= 0
 *   - reserved_stock >= 0
 *   - dispensed_stock >= 0
 *   - reserved_stock + dispensed_stock <= total_stock
 *   - low_stock_threshold >= 0
 *
 * The unique (pharmacy_id, branch_id, medication_id, batch_number)
 * prevents duplicate inventory rows for the same batch.
 */
let PharmacyInventory = class PharmacyInventory {
};
exports.PharmacyInventory = PharmacyInventory;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid', {
        name: 'pharmacy_inventory_id',
    }),
    __metadata("design:type", String)
], PharmacyInventory.prototype, "pharmacy_inventory_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'pharmacy_id' }),
    __metadata("design:type", String)
], PharmacyInventory.prototype, "pharmacy_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'branch_id' }),
    __metadata("design:type", String)
], PharmacyInventory.prototype, "branch_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'medication_id' }),
    __metadata("design:type", String)
], PharmacyInventory.prototype, "medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0, name: 'total_stock' }),
    __metadata("design:type", Number)
], PharmacyInventory.prototype, "total_stock", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0, name: 'reserved_stock' }),
    __metadata("design:type", Number)
], PharmacyInventory.prototype, "reserved_stock", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0, name: 'dispensed_stock' }),
    __metadata("design:type", Number)
], PharmacyInventory.prototype, "dispensed_stock", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date', nullable: true, name: 'expiration_date' }),
    __metadata("design:type", Date)
], PharmacyInventory.prototype, "expiration_date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true, name: 'batch_number' }),
    __metadata("design:type", String)
], PharmacyInventory.prototype, "batch_number", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 10, name: 'low_stock_threshold' }),
    __metadata("design:type", Number)
], PharmacyInventory.prototype, "low_stock_threshold", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], PharmacyInventory.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz', name: 'updated_at' }),
    __metadata("design:type", Date)
], PharmacyInventory.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => pharmacy_entity_1.Pharmacy, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'pharmacy_id' }),
    __metadata("design:type", pharmacy_entity_1.Pharmacy)
], PharmacyInventory.prototype, "pharmacy", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => pharmacy_branch_entity_1.PharmacyBranch, {
        onDelete: 'RESTRICT',
        nullable: true,
    }),
    (0, typeorm_1.JoinColumn)({ name: 'branch_id' }),
    __metadata("design:type", pharmacy_branch_entity_1.PharmacyBranch)
], PharmacyInventory.prototype, "branch", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => medication_entity_1.Medication, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'medication_id' }),
    __metadata("design:type", medication_entity_1.Medication)
], PharmacyInventory.prototype, "medication", void 0);
exports.PharmacyInventory = PharmacyInventory = __decorate([
    (0, typeorm_1.Entity)({ schema: 'pharmacy', name: 'pharmacy_inventory' }),
    (0, typeorm_1.Unique)('UQ_pharmacy_inventory_unique', [
        'pharmacy_id',
        'branch_id',
        'medication_id',
        'batch_number',
    ]),
    (0, typeorm_1.Index)(['pharmacy_id']),
    (0, typeorm_1.Index)(['branch_id']),
    (0, typeorm_1.Index)(['medication_id']),
    (0, typeorm_1.Check)('CHK_pharmacy_inventory_total_nonneg', '"total_stock" >= 0'),
    (0, typeorm_1.Check)('CHK_pharmacy_inventory_reserved_nonneg', '"reserved_stock" >= 0'),
    (0, typeorm_1.Check)('CHK_pharmacy_inventory_dispensed_nonneg', '"dispensed_stock" >= 0'),
    (0, typeorm_1.Check)('CHK_pharmacy_inventory_reserved_le_total', '"reserved_stock" <= "total_stock"'),
    (0, typeorm_1.Check)('CHK_pharmacy_inventory_dispensed_le_total', '"dispensed_stock" <= "total_stock"'),
    (0, typeorm_1.Check)('CHK_pharmacy_inventory_threshold_nonneg', '"low_stock_threshold" >= 0'),
    (0, typeorm_1.Check)('CHK_pharmacy_inventory_branch_in_pharmacy', '"branch_id" IS NULL OR EXISTS (SELECT 1 FROM pharmacy.pharmacies p WHERE p.pharmacy_id = "pharmacy_id")')
], PharmacyInventory);
