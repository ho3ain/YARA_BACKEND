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
exports.PharmacyBranch = void 0;
const typeorm_1 = require("typeorm");
const pharmacy_entity_1 = require("./pharmacy.entity");
/**
 * PharmacyBranch.
 *
 * PHA-003: A branch is owned by exactly one Pharmacy. The pharmacy_id
 * FK is required. Cross-branch queries must respect the parent
 * pharmacy scope.
 */
let PharmacyBranch = class PharmacyBranch {
};
exports.PharmacyBranch = PharmacyBranch;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], PharmacyBranch.prototype, "branch_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'pharmacy_id' }),
    __metadata("design:type", String)
], PharmacyBranch.prototype, "pharmacy_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, name: 'branch_name' }),
    __metadata("design:type", String)
], PharmacyBranch.prototype, "branch_name", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true, name: 'address' }),
    __metadata("design:type", String)
], PharmacyBranch.prototype, "address", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 20, nullable: true, name: 'phone_number' }),
    __metadata("design:type", String)
], PharmacyBranch.prototype, "phone_number", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'decimal',
        precision: 9,
        scale: 6,
        nullable: true,
        name: 'latitude',
    }),
    __metadata("design:type", String)
], PharmacyBranch.prototype, "latitude", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'decimal',
        precision: 9,
        scale: 6,
        nullable: true,
        name: 'longitude',
    }),
    __metadata("design:type", String)
], PharmacyBranch.prototype, "longitude", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], PharmacyBranch.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz', name: 'updated_at' }),
    __metadata("design:type", Date)
], PharmacyBranch.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => pharmacy_entity_1.Pharmacy, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'pharmacy_id' }),
    __metadata("design:type", pharmacy_entity_1.Pharmacy)
], PharmacyBranch.prototype, "pharmacy", void 0);
exports.PharmacyBranch = PharmacyBranch = __decorate([
    (0, typeorm_1.Entity)({ schema: 'pharmacy', name: 'pharmacy_branches' }),
    (0, typeorm_1.Index)(['pharmacy_id'])
], PharmacyBranch);
