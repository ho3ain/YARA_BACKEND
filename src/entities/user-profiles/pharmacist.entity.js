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
exports.Pharmacist = void 0;
const typeorm_1 = require("typeorm");
const user_entity_1 = require("../auth/user.entity");
const pharmacy_entity_1 = require("../pharmacy/pharmacy.entity");
/**
 * Pharmacist entity.
 *
 * PHA-001: Canonical identity is `pharmacist_id` (this entity's PK).
 * The `User` link is `user_id` (unique).
 *
 * PHA-002: `pharmacy_id` is preserved as a deprecated legacy field
 * for backfill compatibility. The canonical Pharmacy ownership
 * relation lives on `Pharmacy.owner_pharmacist_id`. New code must
 * not treat `Pharmacist.pharmacy_id` as the ownership source.
 */
let Pharmacist = class Pharmacist {
};
exports.Pharmacist = Pharmacist;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid', {
        name: 'pharmacist_id',
    }),
    __metadata("design:type", String)
], Pharmacist.prototype, "pharmacist_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', unique: true }),
    __metadata("design:type", String)
], Pharmacist.prototype, "user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], Pharmacist.prototype, "pharmacy_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100 }),
    __metadata("design:type", String)
], Pharmacist.prototype, "first_name", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100 }),
    __metadata("design:type", String)
], Pharmacist.prototype, "last_name", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 100,
        unique: true,
    }),
    __metadata("design:type", String)
], Pharmacist.prototype, "license_number", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 255,
        nullable: true,
    }),
    __metadata("design:type", String)
], Pharmacist.prototype, "profile_picture_url", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], Pharmacist.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], Pharmacist.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, {
        onDelete: 'CASCADE',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'user_id' }),
    __metadata("design:type", user_entity_1.User)
], Pharmacist.prototype, "user", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => pharmacy_entity_1.Pharmacy, {
        nullable: true,
        onDelete: 'SET NULL',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'pharmacy_id' }),
    __metadata("design:type", pharmacy_entity_1.Pharmacy)
], Pharmacist.prototype, "pharmacy", void 0);
exports.Pharmacist = Pharmacist = __decorate([
    (0, typeorm_1.Entity)({ schema: 'user_profiles', name: 'pharmacists' }),
    (0, typeorm_1.Index)(['user_id'], { unique: true }),
    (0, typeorm_1.Index)(['pharmacy_id']),
    (0, typeorm_1.Check)('CHK_pharmacist_license_nonempty', 'LENGTH("license_number") > 0')
], Pharmacist);
