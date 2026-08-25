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
exports.ConnectionAudit = void 0;
const typeorm_1 = require("typeorm");
/**
 * ConnectionAudit — Lifecycle event log.
 *
 * NO sensitive data is stored here:
 *   - NO access tokens, NO refresh tokens
 *   - NO plaintext codes (only code_hash, which is itself not stored here)
 *   - NO health data
 *   - NO PHI/PII beyond actor_account_id and timestamps
 *
 * Events:
 *   - CONNECTION_REQUEST_CREATED
 *   - CONNECTION_CODE_USED         (lookup by code, with attempt count)
 *   - CONNECTION_QR_SCANNED        (lookup by qr_ref)
 *   - CONNECTION_ACCEPTED
 *   - CONNECTION_REJECTED
 *   - CONNECTION_EXPIRED           (set by cleanup or accept attempt)
 *   - CONNECTION_REVOKED           (requester cancelled)
 *   - CONNECTION_REGENERATED       (old code invalidated, new one created)
 *   - CONNECTION_PERMISSIONS_UPDATED
 *   - CONNECTION_REVOKED_POST_ACCEPT (target revoked after Connection was active)
 *   - CONNECTION_LOOKUP_FAILED     (security: brute-force attempt)
 */
let ConnectionAudit = class ConnectionAudit {
};
exports.ConnectionAudit = ConnectionAudit;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ConnectionAudit.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)('varchar', { length: 100 }),
    __metadata("design:type", String)
], ConnectionAudit.prototype, "event", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'connection_request_id', nullable: true }),
    __metadata("design:type", String)
], ConnectionAudit.prototype, "connection_request_id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'connection_id', nullable: true }),
    __metadata("design:type", String)
], ConnectionAudit.prototype, "connection_id", void 0);
__decorate([
    (0, typeorm_1.Column)('uuid', { name: 'actor_account_id' }),
    __metadata("design:type", String)
], ConnectionAudit.prototype, "actor_account_id", void 0);
__decorate([
    (0, typeorm_1.Column)('jsonb', { nullable: true }),
    __metadata("design:type", Object)
], ConnectionAudit.prototype, "metadata", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'timestamp' }),
    __metadata("design:type", Date)
], ConnectionAudit.prototype, "timestamp", void 0);
exports.ConnectionAudit = ConnectionAudit = __decorate([
    (0, typeorm_1.Entity)('connection_audits'),
    (0, typeorm_1.Index)('IX_connection_audit_event_ts', ['event', 'timestamp']),
    (0, typeorm_1.Index)('IX_connection_audit_request', ['connection_request_id']),
    (0, typeorm_1.Index)('IX_connection_audit_connection', ['connection_id']),
    (0, typeorm_1.Index)('IX_connection_audit_actor', ['actor_account_id'])
], ConnectionAudit);
