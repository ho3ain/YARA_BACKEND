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
exports.ConnectionController = void 0;
const common_1 = require("@nestjs/common");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const connection_service_1 = require("../services/connection.service");
const connection_query_dto_1 = require("../dto/connection-query.dto");
const update_connection_permissions_dto_1 = require("../dto/update-connection-permissions.dto");
/**
 * ConnectionController — Generic post-accept Connection management.
 */
let ConnectionController = class ConnectionController {
    constructor(connectionService) {
        this.connectionService = connectionService;
    }
    /**
     * List connections visible to the actor.
     */
    async list(req, query, user) {
        const result = await this.connectionService.list({ accountId: user.user_id, personId: user.user_id }, // V1 simplified
        {
            type: query.type,
            status: query.status,
            page: query.page,
            limit: query.limit,
        });
        return {
            items: result.items,
            page: result.page,
            limit: result.limit,
            total: result.total,
            total_pages: Math.ceil(result.total / result.limit),
        };
    }
    /**
     * Get a single connection.
     */
    async getById(id, user) {
        return this.connectionService.getById(id, {
            accountId: user.user_id,
            personId: user.user_id,
        });
    }
    /**
     * Update connection permissions.
     * Only the data owner (target_person) can do this.
     */
    async updatePermissions(id, dto, user) {
        return this.connectionService.updatePermissions(id, user.user_id, user.user_id, // V1 simplified
        dto.permissions);
    }
    /**
     * Revoke a connection.
     */
    async revoke(id, user) {
        await this.connectionService.revoke(id, user.user_id, user.user_id);
        return { message: 'Connection revoked' };
    }
};
exports.ConnectionController = ConnectionController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Query)(new common_1.ValidationPipe({ whitelist: true, transform: true }))),
    __param(2, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, connection_query_dto_1.ConnectionQueryDto, Object]),
    __metadata("design:returntype", Promise)
], ConnectionController.prototype, "list", null);
__decorate([
    (0, common_1.Get)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], ConnectionController.prototype, "getById", null);
__decorate([
    (0, common_1.Patch)(':id/permissions'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(1, (0, common_1.Body)(new common_1.ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))),
    __param(2, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, update_connection_permissions_dto_1.UpdateConnectionPermissionsDto, Object]),
    __metadata("design:returntype", Promise)
], ConnectionController.prototype, "updatePermissions", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], ConnectionController.prototype, "revoke", null);
exports.ConnectionController = ConnectionController = __decorate([
    (0, common_1.Controller)('connections'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard),
    __metadata("design:paramtypes", [connection_service_1.ConnectionService])
], ConnectionController);
