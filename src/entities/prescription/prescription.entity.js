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
exports.Prescription = exports.PRESCRIPTION_TRANSITIONS = exports.PRESCRIPTION_TERMINAL_STATUSES = void 0;
const typeorm_1 = require("typeorm");
const pharmacy_entity_1 = require("../pharmacy/pharmacy.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const pharmacist_entity_1 = require("../user-profiles/pharmacist.entity");
const prescription_item_entity_1 = require("./prescription-item.entity");
const refill_request_entity_1 = require("../medication/refill-request.entity");
exports.PRESCRIPTION_TERMINAL_STATUSES = [
    'REJECTED',
    'CONVERTED',
    'CANCELLED',
    'EXPIRED',
    'FILLED',
];
/**
 * Canonical state machine (PRE-004).
 *
 * PENDING     → ACCEPTED
 * PENDING     → REJECTED        (terminal)
 * PENDING     → CANCELLED       (terminal)
 * PENDING     → CONVERTED       (terminal — direct accept by patient)
 * PENDING     → EXPIRED         (terminal — automatic)
 * ACCEPTED    → FILLED          (terminal)
 * ACCEPTED    → CANCELLED       (terminal)
 */
exports.PRESCRIPTION_TRANSITIONS = {
    PENDING: ['ACCEPTED', 'REJECTED', 'CANCELLED', 'CONVERTED', 'EXPIRED'],
    ACCEPTED: ['FILLED', 'CANCELLED'],
    REJECTED: [],
    CONVERTED: [],
    CANCELLED: [],
    EXPIRED: [],
    FILLED: [],
};
let Prescription = class Prescription {
};
exports.Prescription = Prescription;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid', { name: 'prescription_id' }),
    __metadata("design:type", String)
], Prescription.prototype, "prescription_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'pharmacy_id' }),
    __metadata("design:type", String)
], Prescription.prototype, "pharmacy_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'pharmacist_id', nullable: true }),
    __metadata("design:type", String)
], Prescription.prototype, "pharmacist_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_id' }),
    __metadata("design:type", String)
], Prescription.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 200,
        nullable: true,
        name: 'doctor_name',
    }),
    __metadata("design:type", String)
], Prescription.prototype, "doctor_name", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 100,
        nullable: true,
        name: 'doctor_license',
    }),
    __metadata("design:type", String)
], Prescription.prototype, "doctor_license", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date', name: 'prescription_date' }),
    __metadata("design:type", Date)
], Prescription.prototype, "prescription_date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true, name: 'notes' }),
    __metadata("design:type", String)
], Prescription.prototype, "notes", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 50,
        default: 'PENDING',
        name: 'status',
    }),
    __metadata("design:type", String)
], Prescription.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'refill_request_id', nullable: true }),
    __metadata("design:type", String)
], Prescription.prototype, "refill_request_id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 200,
        nullable: true,
        name: 'idempotency_key',
    }),
    __metadata("design:type", String)
], Prescription.prototype, "idempotency_key", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz', name: 'created_at' }),
    __metadata("design:type", Date)
], Prescription.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz', name: 'updated_at' }),
    __metadata("design:type", Date)
], Prescription.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => pharmacy_entity_1.Pharmacy, (pharmacy) => pharmacy.prescriptions, {
        onDelete: 'RESTRICT',
    }),
    (0, typeorm_1.JoinColumn)({
        name: 'pharmacy_id',
        referencedColumnName: 'pharmacy_id',
    }),
    __metadata("design:type", pharmacy_entity_1.Pharmacy)
], Prescription.prototype, "pharmacy", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => pharmacist_entity_1.Pharmacist, {
        nullable: true,
        onDelete: 'SET NULL',
    }),
    (0, typeorm_1.JoinColumn)({
        name: 'pharmacist_id',
        referencedColumnName: 'pharmacist_id',
    }),
    __metadata("design:type", pharmacist_entity_1.Pharmacist)
], Prescription.prototype, "pharmacist", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({
        name: 'patient_id',
        referencedColumnName: 'patient_id',
    }),
    __metadata("design:type", patient_entity_1.Patient)
], Prescription.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => refill_request_entity_1.RefillRequest, {
        nullable: true,
        onDelete: 'SET NULL',
    }),
    (0, typeorm_1.JoinColumn)({
        name: 'refill_request_id',
        referencedColumnName: 'id',
    }),
    __metadata("design:type", refill_request_entity_1.RefillRequest)
], Prescription.prototype, "refill_request", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => prescription_item_entity_1.PrescriptionItem, (item) => item.prescription, {
        cascade: false,
    }),
    __metadata("design:type", Array)
], Prescription.prototype, "items", void 0);
exports.Prescription = Prescription = __decorate([
    (0, typeorm_1.Entity)({ schema: 'prescription', name: 'prescriptions' }),
    (0, typeorm_1.Index)(['pharmacy_id']),
    (0, typeorm_1.Index)(['pharmacist_id']),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['prescription_date']),
    (0, typeorm_1.Index)(['status']),
    (0, typeorm_1.Index)(['idempotency_key']),
    (0, typeorm_1.Unique)('UQ_prescription_idempotency_key', ['idempotency_key']),
    (0, typeorm_1.Check)('CHK_prescription_status_valid', `"status" IN ('PENDING','ACCEPTED','REJECTED','CONVERTED','CANCELLED','EXPIRED','FILLED')`)
], Prescription);
