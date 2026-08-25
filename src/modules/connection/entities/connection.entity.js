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
exports.Connection = void 0;
const typeorm_1 = require("typeorm");
const connection_status_enum_1 = require("../enums/connection-status.enum");
const connection_type_enum_1 = require("../enums/connection-type.enum");
/**
 * Connection — Generic, post-accept relationship.
 *
 * Architecture:
 *   - requester_person_id: who created the original ConnectionRequest
 *     (the Patient who wants a Caregiver to have access)
 *   - acceptor_account_id: who accepted the request (the Caregiver's account)
 *   - acceptor_person_id: the Caregiver's person profile id
 *   - target_person_id: whose data is accessible (typically = requester_person_id)
 *
 * This entity is GENERIC and supersedes PatientCaregiver for new code paths.
 * Legacy PatientCaregiver continues to work for V1.0.0-frozen clients.
 *
 * Indexes:
 *   - target_person_id + status: "who has access to me?"
 *   - acceptor_account_id + status: "my accepted connections"
 */
let Connection = class Connection {
};
exports.Connection = Connection;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], Connection.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'requester_person_id' }),
    __metadata("design:type", String)
], Connection.prototype, "requester_person_id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'acceptor_account_id' }),
    __metadata("design:type", String)
], Connection.prototype, "acceptor_account_id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'acceptor_person_id' }),
    __metadata("design:type", String)
], Connection.prototype, "acceptor_person_id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'target_person_id' }),
    __metadata("design:type", String)
], Connection.prototype, "target_person_id", void 0);
__decorate([
    (0, typeorm_1.Column)('varchar', { length: 50 }),
    __metadata("design:type", String)
], Connection.prototype, "connection_type", void 0);
__decorate([
    (0, typeorm_1.Column)('simple-array'),
    __metadata("design:type", Array)
], Connection.prototype, "permissions", void 0);
__decorate([
    (0, typeorm_1.Column)('varchar', { length: 20, default: 'active' }),
    __metadata("design:type", String)
], Connection.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at' }),
    __metadata("design:type", Date)
], Connection.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.Column)('timestamptz', { name: 'revoked_at', nullable: true }),
    __metadata("design:type", Date)
], Connection.prototype, "revoked_at", void 0);
exports.Connection = Connection = __decorate([
    (0, typeorm_1.Entity)('connections'),
    (0, typeorm_1.Index)('IX_connection_target', ['target_person_id', 'status']),
    (0, typeorm_1.Index)('IX_connection_acceptor', ['acceptor_account_id', 'status']),
    (0, typeorm_1.Index)('IX_connection_requester', ['requester_person_id', 'status'])
], Connection);
