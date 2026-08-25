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
exports.ConnectionRequest = void 0;
const typeorm_1 = require("typeorm");
const connection_request_status_enum_1 = require("../enums/connection-request-status.enum");
const connection_type_enum_1 = require("../enums/connection-type.enum");
/**
 * ConnectionRequest — Generic pairing request for any connection type.
 *
 * Lifecycle:
 *   PENDING → (Accept) → ACCEPTED  (consumed_at set; Connection created)
 *           → (Reject) → REJECTED
 *           → (TTL)    → EXPIRED
 *           → (Revoke) → REVOKED
 *
 * Security:
 *   - code_hash: SHA-256 of the 6-digit code (NOT plaintext)
 *   - qr_ref_hash: SHA-256 of an opaque random reference (NOT the code)
 *   - The plaintext code and qr_ref are returned ONLY at create time
 *     (and the QR code is the only place the qr_ref is exposed to the user).
 *
 * Indexes:
 *   - code_hash: UNIQUE (one request per active code)
 *   - qr_ref_hash: UNIQUE (one request per active qr_ref)
 *   - requester_account_id + status + created_at: for "my pending requests"
 *   - expires_at: for cleanup jobs
 */
let ConnectionRequest = class ConnectionRequest {
};
exports.ConnectionRequest = ConnectionRequest;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ConnectionRequest.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'requester_account_id' }),
    __metadata("design:type", String)
], ConnectionRequest.prototype, "requester_account_id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'requester_person_id' }),
    __metadata("design:type", String)
], ConnectionRequest.prototype, "requester_person_id", void 0);
__decorate([
    (0, typeorm_1.Column)('varchar', { length: 50 }),
    __metadata("design:type", String)
], ConnectionRequest.prototype, "connection_type", void 0);
__decorate([
    (0, typeorm_1.Column)('varchar', { length: 50 }),
    __metadata("design:type", String)
], ConnectionRequest.prototype, "target_type", void 0);
__decorate([
    (0, typeorm_1.Column)('simple-array'),
    __metadata("design:type", Array)
], ConnectionRequest.prototype, "requested_permissions", void 0);
__decorate([
    (0, typeorm_1.Column)('varchar', { length: 64, name: 'code_hash' }),
    __metadata("design:type", String)
], ConnectionRequest.prototype, "code_hash", void 0);
__decorate([
    (0, typeorm_1.Column)('varchar', { length: 64, name: 'qr_ref_hash' }),
    __metadata("design:type", String)
], ConnectionRequest.prototype, "qr_ref_hash", void 0);
__decorate([
    (0, typeorm_1.Column)('timestamptz'),
    __metadata("design:type", Date)
], ConnectionRequest.prototype, "expires_at", void 0);
__decorate([
    (0, typeorm_1.Column)('timestamptz', { name: 'consumed_at', nullable: true }),
    __metadata("design:type", Date)
], ConnectionRequest.prototype, "consumed_at", void 0);
__decorate([
    (0, typeorm_1.Column)('varchar', { length: 20, default: 'pending' }),
    __metadata("design:type", String)
], ConnectionRequest.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at' }),
    __metadata("design:type", Date)
], ConnectionRequest.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ name: 'updated_at' }),
    __metadata("design:type", Date)
], ConnectionRequest.prototype, "updated_at", void 0);
exports.ConnectionRequest = ConnectionRequest = __decorate([
    (0, typeorm_1.Entity)('connection_requests'),
    (0, typeorm_1.Index)('UQ_connection_request_code', ['code_hash'], { unique: true }),
    (0, typeorm_1.Index)('UQ_connection_request_qr', ['qr_ref_hash'], { unique: true }),
    (0, typeorm_1.Index)('IX_connection_request_requester', [
        'requester_account_id',
        'status',
        'created_at',
    ]),
    (0, typeorm_1.Index)('IX_connection_request_expires', ['expires_at'])
], ConnectionRequest);
