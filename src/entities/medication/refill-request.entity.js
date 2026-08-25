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
exports.RefillRequest = void 0;
const typeorm_1 = require("typeorm");
const patient_medication_entity_1 = require("./patient-medication.entity");
const pharmacy_entity_1 = require("../pharmacy/pharmacy.entity");
let RefillRequest = class RefillRequest {
};
exports.RefillRequest = RefillRequest;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], RefillRequest.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid'),
    __metadata("design:type", String)
], RefillRequest.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid'),
    __metadata("design:type", String)
], RefillRequest.prototype, "patient_medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], RefillRequest.prototype, "pharmacy_id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 16,
        default: 'PENDING',
    }),
    __metadata("design:type", String)
], RefillRequest.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], RefillRequest.prototype, "note", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], RefillRequest.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], RefillRequest.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_medication_entity_1.PatientMedication, {
        onDelete: 'CASCADE',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_medication_id' }),
    __metadata("design:type", patient_medication_entity_1.PatientMedication)
], RefillRequest.prototype, "patientMedication", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => pharmacy_entity_1.Pharmacy, (pharmacy) => pharmacy.refill_requests, {
        nullable: true,
        onDelete: 'SET NULL',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'pharmacy_id' }),
    __metadata("design:type", pharmacy_entity_1.Pharmacy)
], RefillRequest.prototype, "pharmacy", void 0);
exports.RefillRequest = RefillRequest = __decorate([
    (0, typeorm_1.Entity)({ schema: 'pharmacy', name: 'refill_requests' }),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['patient_medication_id']),
    (0, typeorm_1.Index)(['pharmacy_id']),
    (0, typeorm_1.Index)(['status']),
    (0, typeorm_1.Index)('UQ_refill_requests_pending_patient_medication', ['patient_medication_id'], { unique: true, where: '"status" = \'PENDING\'' })
], RefillRequest);
