"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RequestIdMiddleware = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
/**
 * RequestIdMiddleware (Phase 4C / P4-ERROR-02).
 *
 * Reads the `X-Request-Id` header from the incoming request, or
 * generates a new UUID if not present. The ID is:
 *   - Attached to the request as `req.id` for downstream use.
 *   - Returned in the response via `X-Request-Id` header.
 *   - Included in error responses by AllExceptionsFilter as
 *     `correlation_id`.
 *
 * Frontend can supply its own ID (e.g. from a logging system) to
 * enable end-to-end tracing. The ID format is opaque to the
 * frontend (any string is accepted); backend will use it as-is.
 */
let RequestIdMiddleware = class RequestIdMiddleware {
    use(req, res, next) {
        const headerValue = req.headers['x-request-id'] ||
            req.headers['x-correlation-id'];
        const id = headerValue || (0, crypto_1.randomUUID)();
        // Attach to request for downstream code (e.g. services, error filter).
        req.id = id;
        // Echo back to client.
        res.setHeader('X-Request-Id', id);
        next();
    }
};
exports.RequestIdMiddleware = RequestIdMiddleware;
exports.RequestIdMiddleware = RequestIdMiddleware = __decorate([
    (0, common_1.Injectable)()
], RequestIdMiddleware);
