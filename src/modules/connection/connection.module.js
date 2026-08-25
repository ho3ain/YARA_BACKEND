"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConnectionModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const connection_entity_1 = require("./entities/connection.entity");
const connectionAudit_entity_1 = require("./entities/connectionAudit.entity");
const connectionRequest_entity_1 = require("./entities/connectionRequest.entity");
const connectionAudit_service_1 = require("./services/connectionAudit.service");
const connectionCode_service_1 = require("./services/connectionCode.service");
const connectionRequest_service_1 = require("./services/connectionRequest.service");
const connection_service_1 = require("./services/connection.service");
const connection_controller_1 = require("./controllers/connection.controller");
const connectionRequest_controller_1 = require("./controllers/connectionRequest.controller");
const connection_roles_guard_1 = require("./guards/connection-roles.guard");
/**
 * ConnectionModule — Generic Connection System (V1.1.0 additive).
 *
 * V1 use case: Caregiver.
 * V1.1+ will add: Doctor, Pharmacy, Family, Clinic, Treatment Team.
 *
 * Architecture:
 *   - 3 entities: ConnectionRequest, Connection, ConnectionAudit
 *   - 4 services: Code, Request, Connection, Audit
 *   - 2 controllers: ConnectionRequest (lifecycle), Connection (post-accept)
 *   - 1 guard: roles (light; primary authorization is at service layer)
 *
 * Security:
 *   - Code/QR ref hashed in DB (SHA-256)
 *   - Constant-time comparison
 *   - Rate limiting on /lookup (5 per minute per account)
 *   - Single-use enforcement
 *   - TTL enforced (default 10 min, configurable)
 *   - Self-connection rejected
 *   - Duplicate connection rejected
 *   - All events audited
 */
let ConnectionModule = class ConnectionModule {
};
exports.ConnectionModule = ConnectionModule;
exports.ConnectionModule = ConnectionModule = __decorate([
    (0, common_1.Module)({
        imports: [typeorm_1.TypeOrmModule.forFeature([connection_entity_1.Connection, connectionRequest_entity_1.ConnectionRequest, connectionAudit_entity_1.ConnectionAudit])],
        controllers: [connection_controller_1.ConnectionController, connectionRequest_controller_1.ConnectionRequestController],
        providers: [
            connectionCode_service_1.ConnectionCodeService,
            connectionRequest_service_1.ConnectionRequestService,
            connection_service_1.ConnectionService,
            connectionAudit_service_1.ConnectionAuditService,
            connection_roles_guard_1.ConnectionRolesGuard,
        ],
        exports: [connection_service_1.ConnectionService, connectionRequest_service_1.ConnectionRequestService, connectionCode_service_1.ConnectionCodeService],
    })
], ConnectionModule);
