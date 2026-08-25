"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.IdempotencyMiddleware = exports.SecurityModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const encryption_service_1 = require("./services/encryption.service");
const rls_initializer_service_1 = require("./services/rls-initializer.service");
const security_middleware_1 = require("./security.middleware");
Object.defineProperty(exports, "IdempotencyMiddleware", { enumerable: true, get: function () { return security_middleware_1.IdempotencyMiddleware; } });
const idempotency_key_entity_1 = require("../../entities/public/idempotency-key.entity");
/**
 * SecurityModule.
 *
 * Provides:
 *   - EncryptionService (AES-GCM)
 *   - RlsInitializerService (DB row-level-security bootstrap)
 *   - IdempotencyMiddleware (STAB-12 wiring; applied in app.module
 *     only on idempotent mutation routes)
 */
let SecurityModule = class SecurityModule {
};
exports.SecurityModule = SecurityModule;
exports.SecurityModule = SecurityModule = __decorate([
    (0, common_1.Module)({
        imports: [typeorm_1.TypeOrmModule.forFeature([idempotency_key_entity_1.ApiIdempotencyKey])],
        providers: [encryption_service_1.EncryptionService, rls_initializer_service_1.RlsInitializerService, security_middleware_1.IdempotencyMiddleware],
        exports: [encryption_service_1.EncryptionService, security_middleware_1.IdempotencyMiddleware, idempotency_key_entity_1.ApiIdempotencyKey],
    })
], SecurityModule);
