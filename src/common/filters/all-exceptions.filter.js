"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var AllExceptionsFilter_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AllExceptionsFilter = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
/**
 * AllExceptionsFilter (Phase 4C / P4-ERROR-01 + P4-ERROR-02).
 *
 * Standardizes the error response shape for ALL errors (HttpException
 * and otherwise). The shape is:
 *
 *   {
 *     code: string,           // machine-readable, e.g. "PRESCRIPTION_NOT_FOUND"
 *     message: string,        // human-readable
 *     status: number,         // HTTP status code
 *     details?: unknown,      // optional context (e.g. validation errors)
 *     correlation_id: string, // X-Request-Id header (or generated)
 *     path: string,           // request path
 *     timestamp: string,      // ISO-8601 UTC
 *   }
 *
 * Domain exceptions:
 *   - BadRequestException       → VALIDATION_FAILED / BAD_REQUEST (400)
 *   - UnauthorizedException     → UNAUTHORIZED (401)
 *   - ForbiddenException       → FORBIDDEN (403)
 *   - NotFoundException         → NOT_FOUND (404)
 *   - ConflictException         → CONFLICT (409)
 *   - NotImplementedException   → NOT_IMPLEMENTED (501)
 *   - InternalServerErrorException → INTERNAL_ERROR (500)
 *   - HttpException (other)     → <status> <reason>
 *   - any other Error           → INTERNAL_ERROR (500)
 *
 * Note: this filter does NOT log stack traces (those are still logged
 * by NestJS default exception logger). It only shapes the HTTP response.
 */
let AllExceptionsFilter = AllExceptionsFilter_1 = class AllExceptionsFilter {
    constructor() {
        this.logger = new common_1.Logger(AllExceptionsFilter_1.name);
    }
    catch(exception, host) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse();
        const request = ctx.getRequest();
        // Extract correlation ID from header (set by RequestIdMiddleware)
        // or generate a new one if not present.
        const correlationId = request.headers['x-request-id'] ||
            request.headers['x-correlation-id'] ||
            (0, crypto_1.randomUUID)();
        const { status, code, message, details } = this.mapException(exception);
        // Log only 5xx (server errors). 4xx is normal client behavior.
        if (status >= 500) {
            const stack = exception instanceof Error ? exception.stack : undefined;
            this.logger.error(`[${correlationId}] ${request.method} ${request.url} -> ${status} ${code}: ${message}`, stack);
        }
        else {
            this.logger.warn(`[${correlationId}] ${request.method} ${request.url} -> ${status} ${code}: ${message}`);
        }
        // Always include X-Request-Id in the response.
        response.setHeader('X-Request-Id', correlationId);
        const body = {
            code,
            message,
            status,
            correlation_id: correlationId,
            path: request.url,
            timestamp: new Date().toISOString(),
        };
        if (details !== undefined) {
            body.details = details;
        }
        response.status(status).json(body);
    }
    /**
     * Map any exception to a (status, code, message, details) tuple.
     * `code` is a stable, machine-readable identifier; `message` is
     * human-readable and may change between versions.
     */
    mapException(exception) {
        if (exception instanceof common_1.HttpException) {
            const status = exception.getStatus();
            const res = exception.getResponse();
            const { code, message, details } = this.normalizeHttpResponse(res, status);
            return { status, code, message, details };
        }
        if (exception instanceof Error) {
            return {
                status: common_1.HttpStatus.INTERNAL_SERVER_ERROR,
                code: 'INTERNAL_ERROR',
                message: 'Internal server error',
            };
        }
        return {
            status: common_1.HttpStatus.INTERNAL_SERVER_ERROR,
            code: 'INTERNAL_ERROR',
            message: 'Internal server error',
        };
    }
    /**
     * Normalize the response from `HttpException.getResponse()`.
     * NestJS default: string (message only) or { statusCode, message, error }.
     */
    normalizeHttpResponse(res, status) {
        if (typeof res === 'string') {
            return {
                code: this.statusToCode(status),
                message: res,
            };
        }
        const obj = res;
        const message = (typeof obj.message === 'string' ? obj.message : null) ||
            this.statusToMessage(status);
        const details = this.extractDetails(obj);
        return {
            code: this.statusToCode(status),
            message,
            details: Object.keys(details).length > 0 ? details : undefined,
        };
    }
    extractDetails(obj) {
        const result = {};
        // class-validator returns array of error messages
        if (Array.isArray(obj.message)) {
            result.validation_errors = obj.message;
        }
        // Custom error code if provided
        if (typeof obj.code === 'string' && obj.code !== this.statusToCode(obj.status)) {
            result.code = obj.code;
        }
        return result;
    }
    statusToCode(status) {
        switch (status) {
            case common_1.HttpStatus.BAD_REQUEST:
                return 'BAD_REQUEST';
            case common_1.HttpStatus.UNAUTHORIZED:
                return 'UNAUTHORIZED';
            case common_1.HttpStatus.FORBIDDEN:
                return 'FORBIDDEN';
            case common_1.HttpStatus.NOT_FOUND:
                return 'NOT_FOUND';
            case common_1.HttpStatus.CONFLICT:
                return 'CONFLICT';
            case common_1.HttpStatus.UNPROCESSABLE_ENTITY:
                return 'UNPROCESSABLE_ENTITY';
            case common_1.HttpStatus.TOO_MANY_REQUESTS:
                return 'TOO_MANY_REQUESTS';
            case common_1.HttpStatus.NOT_IMPLEMENTED:
                return 'NOT_IMPLEMENTED';
            case common_1.HttpStatus.SERVICE_UNAVAILABLE:
                return 'SERVICE_UNAVAILABLE';
            case common_1.HttpStatus.INTERNAL_SERVER_ERROR:
                return 'INTERNAL_ERROR';
            default:
                if (status >= 400 && status < 500) {
                    return `HTTP_${status}`;
                }
                if (status >= 500) {
                    return `SERVER_ERROR_${status}`;
                }
                return `HTTP_${status}`;
        }
    }
    statusToMessage(status) {
        switch (status) {
            case common_1.HttpStatus.BAD_REQUEST:
                return 'Bad request';
            case common_1.HttpStatus.UNAUTHORIZED:
                return 'Unauthorized';
            case common_1.HttpStatus.FORBIDDEN:
                return 'Forbidden';
            case common_1.HttpStatus.NOT_FOUND:
                return 'Not found';
            case common_1.HttpStatus.CONFLICT:
                return 'Conflict';
            case common_1.HttpStatus.UNPROCESSABLE_ENTITY:
                return 'Unprocessable entity';
            case common_1.HttpStatus.TOO_MANY_REQUESTS:
                return 'Too many requests';
            case common_1.HttpStatus.NOT_IMPLEMENTED:
                return 'Not implemented';
            case common_1.HttpStatus.SERVICE_UNAVAILABLE:
                return 'Service unavailable';
            case common_1.HttpStatus.INTERNAL_SERVER_ERROR:
                return 'Internal server error';
            default:
                return 'Error';
        }
    }
};
exports.AllExceptionsFilter = AllExceptionsFilter;
exports.AllExceptionsFilter = AllExceptionsFilter = AllExceptionsFilter_1 = __decorate([
    (0, common_1.Catch)()
], AllExceptionsFilter);
