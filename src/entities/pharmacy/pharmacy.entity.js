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
exports.Pharmacy = void 0;
const typeorm_1 = require("typeorm");
const pharmacist_entity_1 = require("../user-profiles/pharmacist.entity");
const prescription_entity_1 = require("../prescription/prescription.entity");
const refill_request_entity_1 = require("../medication/refill-request.entity");
/**
 * Pharmacy entity.
 *
 * PHA-001: Canonical ownership is `owner_pharmacist_id` → `Pharmacist.pharmacist_id`.
 * The previous `owner_id` → `Pharmacist.user_id` link is preserved as
 * `@deprecated` for backfill. New code MUST use `owner_pharmacist_id`.
 *
 * PHA-003: Pharmacy is the canonical owner of PharmacyBranch and
 * PharmacyInventory. Cross-pharmacy access is impossible by construction
 * because the inventory row has its own `pharmacy_id` FK.
 */
let Pharmacy = class Pharmacy {
};
exports.Pharmacy = Pharmacy;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid', {
        name: 'pharmacy_id',
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "pharmacy_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'owner_pharmacist_id' }),
    __metadata("design:type", String)
], Pharmacy.prototype, "owner_pharmacist_id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => pharmacist_entity_1.Pharmacist, {
        onDelete: 'RESTRICT',
        nullable: false,
    }),
    (0, typeorm_1.JoinColumn)({
        name: 'owner_pharmacist_id',
        referencedColumnName: 'pharmacist_id',
    }),
    __metadata("design:type", pharmacist_entity_1.Pharmacist)
], Pharmacy.prototype, "owner", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'uuid',
        nullable: true,
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "owner_id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 255,
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "name", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'text',
        nullable: true,
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "address", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 20,
        nullable: true,
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "phone_number", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 255,
        nullable: true,
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "email", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'decimal',
        precision: 9,
        scale: 6,
        nullable: true,
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "latitude", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'decimal',
        precision: 9,
        scale: 6,
        nullable: true,
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "longitude", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 100,
        unique: true,
    }),
    __metadata("design:type", String)
], Pharmacy.prototype, "license_number", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'boolean',
        default: true,
    }),
    __metadata("design:type", Boolean)
], Pharmacy.prototype, "is_active", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({
        type: 'timestamptz',
    }),
    __metadata("design:type", Date)
], Pharmacy.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({
        type: 'timestamptz',
    }),
    __metadata("design:type", Date)
], Pharmacy.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => prescription_entity_1.Prescription, (prescription) => prescription.pharmacy),
    __metadata("design:type", Array)
], Pharmacy.prototype, "prescriptions", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => refill_request_entity_1.RefillRequest, (refillRequest) => refillRequest.pharmacy),
    __metadata("design:type", Array)
], Pharmacy.prototype, "refill_requests", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => require('../pharmacy/pharmacy-inventory.entity').PharmacyInventory, (inv) => inv.pharmacy),
    __metadata("design:type", Array)
], Pharmacy.prototype, "inventory", void 0);
exports.Pharmacy = Pharmacy = __decorate([
    (0, typeorm_1.Entity)({ schema: 'pharmacy', name: 'pharmacies' }),
    (0, typeorm_1.Index)(['name']),
    (0, typeorm_1.Index)(['license_number']),
    (0, typeorm_1.Index)(['owner_pharmacist_id'])
], Pharmacy);
