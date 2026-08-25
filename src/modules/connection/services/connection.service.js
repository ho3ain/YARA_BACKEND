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
exports.ConnectionService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const connection_entity_1 = require("../entities/connection.entity");
const connection_status_enum_1 = require("../enums/connection-status.enum");
const connectionRequest_service_1 = require("./connectionRequest.service");
const connectionAudit_service_1 = require("./connectionAudit.service");
let ConnectionService = class ConnectionService {
    constructor(connectionRepo, requestService, auditService, dataSource) {
        this.connectionRepo = connectionRepo;
        this.requestService = requestService;
        this.auditService = auditService;
        this.dataSource = dataSource;
    }
    /**
     * Accept a connection request and create the Connection.
     * Atomic operation: validates request, marks consumed, creates connection.
     */
    async acceptRequest(input) {
        return this.dataSource.transaction(async (manager) => {
            // 1. Mark the request as accepted (locks row)
            const accepted = await this.requestService.acceptInTransaction(input.requestId, input.acceptorAccountId);
            // 2. Duplicate connection check
            const existing = await manager.findOne(connection_entity_1.Connection, {
                where: {
                    requester_person_id: accepted.requester_person_id,
                    acceptor_account_id: input.acceptorAccountId,
                    connection_type: accepted.connection_type,
                    status: connection_status_enum_1.ConnectionStatus.ACTIVE,
                },
            });
            if (existing) {
                throw new common_1.ForbiddenException('A connection of this type already exists between these accounts');
            }
            // 3. Create the Connection
            const connection = manager.create(connection_entity_1.Connection, {
                requester_person_id: accepted.requester_person_id,
                acceptor_account_id: input.acceptorAccountId,
                acceptor_person_id: input.acceptorPersonId,
                target_person_id: accepted.requester_person_id,
                connection_type: accepted.connection_type,
                permissions: input.permissions,
                status: connection_status_enum_1.ConnectionStatus.ACTIVE,
                revoked_at: null,
            });
            const saved = await manager.save(connection);
            // 4. Audit
            await this.auditService.record('CONNECTION_ACCEPTED', input.acceptorAccountId, {
                connectionRequestId: accepted.id,
                connectionId: saved.id,
                metadata: {
                    connection_type: saved.connection_type,
                    permissions_count: saved.permissions.length,
                },
            });
            return saved;
        });
    }
    /**
     * List connections visible to the actor.
     *   - As requester (Patient): connections where their person is the target
     *   - As acceptor (Caregiver): connections where they accepted
     * Filters: type, status, pagination.
     */
    async list(actor, options = {}) {
        const page = options.page ?? 1;
        const limit = options.limit ?? 20;
        const where = this.dataSource
            .getRepository(connection_entity_1.Connection)
            .createQueryBuilder('c')
            .where(new typeorm_2.Brackets((qb) => {
            qb.where('c.target_person_id = :pid', { pid: actor.personId })
                .orWhere('c.acceptor_account_id = :aid', { aid: actor.accountId });
        }));
        if (options.type) {
            where.andWhere('c.connection_type = :type', { type: options.type });
        }
        if (options.status) {
            where.andWhere('c.status = :status', { status: options.status });
        }
        else {
            where.andWhere('c.status = :status', {
                status: connection_status_enum_1.ConnectionStatus.ACTIVE,
            });
        }
        const [items, total] = await where
            .orderBy('c.created_at', 'DESC')
            .skip((page - 1) * limit)
            .take(limit)
            .getManyAndCount();
        return { items, total, page, limit };
    }
    async getById(id, actor) {
        const connection = await this.connectionRepo.findOne({ where: { id } });
        if (!connection) {
            throw new common_1.NotFoundException('Connection not found');
        }
        if (connection.target_person_id !== actor.personId &&
            connection.acceptor_account_id !== actor.accountId) {
            throw new common_1.ForbiddenException('You do not have access to this connection');
        }
        return connection;
    }
    async updatePermissions(id, actorAccountId, actorPersonId, permissions) {
        const connection = await this.getById(id, {
            accountId: actorAccountId,
            personId: actorPersonId,
        });
        // Only the target (e.g. Patient) can update permissions
        if (connection.target_person_id !== actorPersonId) {
            throw new common_1.ForbiddenException('Only the data owner can update connection permissions');
        }
        if (connection.status !== connection_status_enum_1.ConnectionStatus.ACTIVE) {
            throw new common_1.ForbiddenException('Cannot update a revoked connection');
        }
        await this.connectionRepo.update({ id }, { permissions });
        await this.auditService.record('CONNECTION_PERMISSIONS_UPDATED', actorAccountId, {
            connectionId: id,
            metadata: { permissions_count: permissions.length },
        });
        return { ...connection, permissions };
    }
    async revoke(id, actorAccountId, actorPersonId) {
        const connection = await this.getById(id, {
            accountId: actorAccountId,
            personId: actorPersonId,
        });
        // Only the target (e.g. Patient) can revoke
        if (connection.target_person_id !== actorPersonId) {
            throw new common_1.ForbiddenException('Only the data owner can revoke the connection');
        }
        if (connection.status !== connection_status_enum_1.ConnectionStatus.ACTIVE) {
            throw new common_1.ForbiddenException('Connection is already revoked');
        }
        await this.connectionRepo.update({ id }, { status: connection_status_enum_1.ConnectionStatus.REVOKED, revoked_at: new Date() });
        await this.auditService.record('CONNECTION_REVOKED', actorAccountId, {
            connectionId: id,
            metadata: { reason: 'owner_revoked' },
        });
    }
};
exports.ConnectionService = ConnectionService;
exports.ConnectionService = ConnectionService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(connection_entity_1.Connection)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        connectionRequest_service_1.ConnectionRequestService,
        connectionAudit_service_1.ConnectionAuditService,
        typeorm_2.DataSource])
], ConnectionService);
