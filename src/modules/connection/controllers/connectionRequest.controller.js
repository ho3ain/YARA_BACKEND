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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConnectionRequestController = void 0;
const common_1 = require("@nestjs/common");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const create_connection_request_dto_1 = require("../dto/create-connection-request.dto");
const lookup_connection_request_dto_1 = require("../dto/lookup-connection-request.dto");
const connectionRequest_service_1 = require("../services/connectionRequest.service");
const connection_service_1 = require("../services/connection.service");
const throttler_1 = require("@nestjs/throttler");
/**
 * ConnectionRequestController — Generic Connection Request endpoints.
 *
 * V1 only allows CAREGIVER connections (enforced in DTO enum + service).
 */
let ConnectionRequestController = class ConnectionRequestController {
    constructor(requestService, connectionService) {
        this.requestService = requestService;
        this.connectionService = connectionService;
    }
    /**
     * Create a new ConnectionRequest.
     * Returns plaintext code + qr_ref (only on this endpoint).
     */
    async create(req, dto, user) {
        const actor = this.resolveActor(user, dto.connection_type, dto.target_type);
        return this.requestService.create(actor, dto.connection_type, dto.target_type, dto.requested_permissions);
    }
    /**
     * Lookup a ConnectionRequest by code or qr_ref.
     * Rate-limited to prevent brute force.
     */
    async lookup(dto, user) {
        return this.requestService.lookup({ user_id: user.user_id, role: user.role }, dto.code, dto.qr_ref);
    }
    /**
     * Get a ConnectionRequest by ID.
     * Only the requester can view it.
     */
    async getById(id, user) {
        const request = await this.requestService.getById(id);
        if (request.requester_account_id !== user.user_id) {
            // Do not leak existence
            return {
                id: request.id,
                status: request.status,
            };
        }
        return {
            id: request.id,
            connection_type: request.connection_type,
            target_type: request.target_type,
            requested_permissions: request.requested_permissions,
            expires_at: request.expires_at.toISOString(),
            status: request.status,
            created_at: request.created_at.toISOString(),
        };
    }
    /**
     * Regenerate a ConnectionRequest.
     * Revokes old + creates new.
     */
    async regenerate(id, user) {
        const existing = await this.requestService.getById(id);
        const actor = this.resolveActor(user, existing.connection_type, existing.target_type);
        return this.requestService.regenerate(id, actor);
    }
    /**
     * Revoke a ConnectionRequest (requester only).
     */
    async revoke(id, user) {
        await this.requestService.revoke(id, user.user_id);
        return { message: 'Connection request revoked' };
    }
    /**
     * Accept a ConnectionRequest.
     * Creates the Connection.
     */
    async accept(id, user) {
        // For V1: acceptor is a Caregiver.
        // person_id resolution: minimal — we need a caregiver person id.
        // In V1 we accept without a separate Caregiver profile (use user_id as fallback).
        // This is a V1 simplification; V1.1+ will require Caregiver profile.
        return this.connectionService.acceptRequest({
            requestId: id,
            acceptorAccountId: user.user_id,
            acceptorPersonId: user.user_id, // V1: simplified
            acceptorPersonType: 'caregiver',
            permissions: [], // Populated from request
        });
    }
    /**
     * Reject a ConnectionRequest.
     */
    async reject(id, user) {
        await this.requestService.reject(id, user.user_id);
        return { message: 'Connection request rejected' };
    }
    /**
     * Helper: resolve the actor (account + person) for a connection request.
     * In V1, the requester is a Patient; the target_type is always patient.
     * For caregiver requests, the requester is a Patient who wants a Caregiver.
     * For V1 we use a simplified model: the requester.person_id is derived
     * from the patient profile linked to the user.
     */
    resolveActor(user, _connectionType, _targetType) {
        // V1 simplification: in V1, only patients create connection requests.
        // The patient_id is resolved by the caller (service) when needed.
        // For V1, we use user_id as a fallback for person_id.
        return {
            account_id: user.user_id,
            person_id: user.user_id, // V1: simplified
            person_type: 'patient',
        };
    }
};
exports.ConnectionRequestController = ConnectionRequestController;
__decorate([
    (0, common_1.Post)(),
    (0, common_1.HttpCode)(common_1.HttpStatus.CREATED),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)(new common_1.ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))),
    __param(2, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_connection_request_dto_1.CreateConnectionRequestDto, Object]),
    __metadata("design:returntype", Promise)
], ConnectionRequestController.prototype, "create", null);
__decorate([
    (0, common_1.Get)('lookup'),
    (0, throttler_1.Throttle)({ default: { limit: 5, ttl: 60000 } }),
    __param(0, (0, common_1.Query)(new common_1.ValidationPipe({ whitelist: true, transform: true }))),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [lookup_connection_request_dto_1.LookupConnectionRequestDto, Object]),
    __metadata("design:returntype", Promise)
], ConnectionRequestController.prototype, "lookup", null);
__decorate([
    (0, common_1.Get)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], ConnectionRequestController.prototype, "getById", null);
__decorate([
    (0, common_1.Post)(':id/regenerate'),
    (0, common_1.HttpCode)(common_1.HttpStatus.CREATED),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], ConnectionRequestController.prototype, "regenerate", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], ConnectionRequestController.prototype, "revoke", null);
__decorate([
    (0, common_1.Post)(':id/accept'),
    (0, common_1.HttpCode)(common_1.HttpStatus.CREATED),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], ConnectionRequestController.prototype, "accept", null);
__decorate([
    (0, common_1.Post)(':id/reject'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], ConnectionRequestController.prototype, "reject", null);
exports.ConnectionRequestController = ConnectionRequestController = __decorate([
    (0, common_1.Controller)('connection-requests'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard),
    __metadata("design:paramtypes", [connectionRequest_service_1.ConnectionRequestService,
        connection_service_1.ConnectionService])
], ConnectionRequestController);
