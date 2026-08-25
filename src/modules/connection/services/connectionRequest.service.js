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
var ConnectionRequestService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConnectionRequestService = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const connectionRequest_entity_1 = require("../entities/connectionRequest.entity");
const connection_request_status_enum_1 = require("../enums/connection-request-status.enum");
const connectionAudit_service_1 = require("./connectionAudit.service");
const connectionCode_service_1 = require("./connectionCode.service");
let ConnectionRequestService = ConnectionRequestService_1 = class ConnectionRequestService {
    constructor(requestRepo, dataSource, codeService, auditService, configService) {
        this.requestRepo = requestRepo;
        this.dataSource = dataSource;
        this.codeService = codeService;
        this.auditService = auditService;
        this.logger = new common_1.Logger(ConnectionRequestService_1.name);
        this.MAX_ACTIVE_REQUESTS_PER_USER = 5;
        this.TTL_MINUTES = Number(configService.get('CONNECTION_CODE_TTL_MINUTES') ?? '10');
    }
    /**
     * Create a new ConnectionRequest.
     *
     * - Generates a 6-digit code and an opaque QR ref
     * - Hashes both for storage
     * - Returns the plaintext values ONCE (caller must display them immediately)
     */
    async create(actor, connectionType, targetType, requestedPermissions) {
        // 1. Enforce max active requests per user
        const activeCount = await this.requestRepo.count({
            where: {
                requester_account_id: actor.account_id,
                status: connection_request_status_enum_1.ConnectionRequestStatus.PENDING,
            },
        });
        if (activeCount >= this.MAX_ACTIVE_REQUESTS_PER_USER) {
            throw new common_1.ConflictException(`You have ${activeCount} pending connection requests. Please wait or cancel one before creating a new one.`);
        }
        // 2. Generate plaintext values
        const code = this.codeService.generateCode();
        const qrRef = this.codeService.generateQrRef();
        const codeHash = this.codeService.hash(code);
        const qrRefHash = this.codeService.hash(qrRef);
        const expiresAt = new Date(Date.now() + this.TTL_MINUTES * 60000);
        // 3. Save (code_hash + qr_ref_hash only)
        const request = this.requestRepo.create({
            requester_account_id: actor.account_id,
            requester_person_id: actor.person_id,
            connection_type: connectionType,
            target_type: targetType,
            requested_permissions: requestedPermissions,
            code_hash: codeHash,
            qr_ref_hash: qrRefHash,
            expires_at: expiresAt,
            consumed_at: null,
            status: connection_request_status_enum_1.ConnectionRequestStatus.PENDING,
        });
        const saved = await this.requestRepo.save(request);
        // 4. Audit
        await this.auditService.record('CONNECTION_REQUEST_CREATED', actor.account_id, {
            connectionRequestId: saved.id,
            metadata: {
                connection_type: connectionType,
                target_type: targetType,
                permissions_count: requestedPermissions.length,
                expires_at: expiresAt.toISOString(),
            },
        });
        return {
            id: saved.id,
            connection_type: connectionType,
            target_type: targetType,
            requested_permissions: requestedPermissions,
            code,
            qr_ref: qrRef,
            expires_at: expiresAt.toISOString(),
            status: connection_request_status_enum_1.ConnectionRequestStatus.PENDING,
            created_at: saved.created_at.toISOString(),
        };
    }
    /**
     * Look up a ConnectionRequest by code or qr_ref.
     *
     * Returns non-sensitive requester identity.
     * Throws:
     *   - 404 NOT_FOUND if not found
     *   - 410 GONE if expired or consumed
     *   - 403 FORBIDDEN if self-lookup
     *   - 400 BAD_REQUEST if neither code nor qr_ref provided
     */
    async lookup(actor, code, qrRef) {
        if (!code && !qrRef) {
            throw new common_1.BadRequestException('Either code or qr_ref must be provided');
        }
        // Find by hash
        const hash = code
            ? this.codeService.hash(code)
            : this.codeService.hash(qrRef);
        const whereCondition = code
            ? { code_hash: hash }
            : { qr_ref_hash: hash };
        const request = await this.requestRepo.findOne({
            where: whereCondition,
        });
        if (!request) {
            await this.auditService.record('CONNECTION_LOOKUP_FAILED', actor.user_id, {
                metadata: { lookup_type: code ? 'code' : 'qr_ref' },
            });
            throw new common_1.NotFoundException('Connection request not found');
        }
        // Self-connection check
        if (request.requester_account_id === actor.user_id) {
            throw new common_1.ForbiddenException('You cannot connect to your own account');
        }
        // Status checks
        if (request.status !== connection_request_status_enum_1.ConnectionRequestStatus.PENDING) {
            throw new common_1.GoneException(`This connection request is ${request.status} and cannot be used`);
        }
        if (request.expires_at.getTime() < Date.now()) {
            // Mark as expired (lazy)
            await this.requestRepo.update({ id: request.id }, { status: connection_request_status_enum_1.ConnectionRequestStatus.EXPIRED });
            await this.auditService.record('CONNECTION_EXPIRED', actor.user_id, { connectionRequestId: request.id });
            throw new common_1.GoneException('This connection request has expired');
        }
        // Audit
        await this.auditService.record(code ? 'CONNECTION_CODE_USED' : 'CONNECTION_QR_SCANNED', actor.user_id, { connectionRequestId: request.id });
        // Return non-sensitive identity. The real identity resolution is
        // delegated to the controller, which can enrich from Patient/Caregiver
        // services.
        return {
            connection_request: {
                id: request.id,
                connection_type: request.connection_type,
                target_type: request.target_type,
                requested_permissions: request.requested_permissions,
                expires_at: request.expires_at.toISOString(),
                status: request.status,
            },
            requester_identity: {
                display_name: 'کاربر', // Placeholder — enriched by controller
                avatar_url: undefined,
                account_type: 'patient',
            },
        };
    }
    async getById(id) {
        const request = await this.requestRepo.findOne({ where: { id } });
        if (!request) {
            throw new common_1.NotFoundException('Connection request not found');
        }
        return request;
    }
    /**
     * Accept a ConnectionRequest.
     *
     * Uses a transaction to atomically:
     *   1. Lock the request row
     *   2. Validate (status pending, not expired, not self)
     *   3. Mark as accepted (consumed)
     *   4. Caller will then create Connection in same transaction
     */
    async acceptInTransaction(requestId, acceptorAccountId) {
        return this.dataSource.transaction(async (manager) => {
            const request = await manager
                .createQueryBuilder(connectionRequest_entity_1.ConnectionRequest, 'cr')
                .setLock('pessimistic_write')
                .where('cr.id = :id', { id: requestId })
                .getOne();
            if (!request) {
                throw new common_1.NotFoundException('Connection request not found');
            }
            if (request.requester_account_id === acceptorAccountId) {
                throw new common_1.ForbiddenException('You cannot accept your own connection request');
            }
            if (request.status !== connection_request_status_enum_1.ConnectionRequestStatus.PENDING) {
                throw new common_1.GoneException(`This connection request is ${request.status} and cannot be accepted`);
            }
            if (request.expires_at.getTime() < Date.now()) {
                await manager.update(connectionRequest_entity_1.ConnectionRequest, { id: request.id }, { status: connection_request_status_enum_1.ConnectionRequestStatus.EXPIRED });
                throw new common_1.GoneException('This connection request has expired');
            }
            await manager.update(connectionRequest_entity_1.ConnectionRequest, { id: request.id }, {
                status: connection_request_status_enum_1.ConnectionRequestStatus.ACCEPTED,
                consumed_at: new Date(),
            });
            return { ...request, status: connection_request_status_enum_1.ConnectionRequestStatus.ACCEPTED, consumed_at: new Date() };
        });
    }
    async reject(requestId, actorAccountId) {
        const request = await this.getById(requestId);
        if (request.requester_account_id === actorAccountId) {
            throw new common_1.ForbiddenException('You cannot reject your own connection request');
        }
        if (request.status !== connection_request_status_enum_1.ConnectionRequestStatus.PENDING) {
            throw new common_1.GoneException(`This connection request is already ${request.status}`);
        }
        await this.requestRepo.update({ id: requestId }, { status: connection_request_status_enum_1.ConnectionRequestStatus.REJECTED });
        await this.auditService.record('CONNECTION_REJECTED', actorAccountId, { connectionRequestId: requestId });
    }
    async revoke(requestId, actorAccountId) {
        const request = await this.getById(requestId);
        if (request.requester_account_id !== actorAccountId) {
            throw new common_1.ForbiddenException('Only the requester can revoke a connection request');
        }
        if (request.status !== connection_request_status_enum_1.ConnectionRequestStatus.PENDING) {
            throw new common_1.GoneException(`This connection request is already ${request.status}`);
        }
        await this.requestRepo.update({ id: requestId }, { status: connection_request_status_enum_1.ConnectionRequestStatus.REVOKED });
        await this.auditService.record('CONNECTION_REVOKED', actorAccountId, { connectionRequestId: requestId });
    }
    /**
     * Regenerate: revoke current, create new.
     * Returns the new request (with new code + qr_ref).
     */
    async regenerate(requestId, actor) {
        const old = await this.getById(requestId);
        if (old.requester_account_id !== actor.account_id) {
            throw new common_1.ForbiddenException('Only the requester can regenerate a connection request');
        }
        if (old.status !== connection_request_status_enum_1.ConnectionRequestStatus.PENDING) {
            throw new common_1.GoneException(`This connection request is ${old.status} and cannot be regenerated`);
        }
        // Revoke old
        await this.requestRepo.update({ id: requestId }, { status: connection_request_status_enum_1.ConnectionRequestStatus.REVOKED });
        await this.auditService.record('CONNECTION_REVOKED', actor.account_id, {
            connectionRequestId: requestId,
            metadata: { reason: 'regenerated' },
        });
        // Create new (audit "regenerated" as well)
        const created = await this.create(actor, old.connection_type, old.target_type, old.requested_permissions);
        await this.auditService.record('CONNECTION_REGENERATED', actor.account_id, {
            connectionRequestId: created.id,
            metadata: { previous_request_id: requestId },
        });
        return created;
    }
    /**
     * Cleanup: mark expired requests as EXPIRED.
     * Should be called periodically (cron).
     */
    async cleanupExpired() {
        const result = await this.requestRepo
            .createQueryBuilder()
            .update(connectionRequest_entity_1.ConnectionRequest)
            .set({ status: connection_request_status_enum_1.ConnectionRequestStatus.EXPIRED })
            .where('status = :pending', {
            pending: connection_request_status_enum_1.ConnectionRequestStatus.PENDING,
        })
            .andWhere('expires_at < :now', { now: new Date() })
            .execute();
        return result.affected || 0;
    }
};
exports.ConnectionRequestService = ConnectionRequestService;
exports.ConnectionRequestService = ConnectionRequestService = ConnectionRequestService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(connectionRequest_entity_1.ConnectionRequest)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.DataSource,
        connectionCode_service_1.ConnectionCodeService,
        connectionAudit_service_1.ConnectionAuditService,
        config_1.ConfigService])
], ConnectionRequestService);
