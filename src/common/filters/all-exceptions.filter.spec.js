"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const all_exceptions_filter_1 = require("./all-exceptions.filter");
const common_1 = require("@nestjs/common");
/**
 * Foundation test for AllExceptionsFilter (Phase 4C / P4-ERROR-01).
 *
 * Verifies that the standard error response shape is produced for
 * every common exception type. Does NOT require a live database.
 *
 * Test execution: BLOCKED in current env (Jest binary not installed).
 * Re-enable when `npm install` (without --ignore-scripts) is run.
 */
describe('AllExceptionsFilter (Phase 4C)', () => {
    let filter;
    let mockResponse;
    let mockRequest;
    let mockHost;
    beforeEach(() => {
        filter = new all_exceptions_filter_1.AllExceptionsFilter();
        mockResponse = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
            setHeader: jest.fn().mockReturnThis(),
        };
        mockRequest = {
            method: 'GET',
            url: '/test',
            headers: {},
        };
        mockHost = {
            switchToHttp: () => ({
                getResponse: () => mockResponse,
                getRequest: () => mockRequest,
            }),
        };
    });
    const invoke = (exception) => {
        filter.catch(exception, mockHost);
        return mockResponse.json.mock.calls[0][0];
    };
    it('should produce standard shape for BadRequestException', () => {
        const body = invoke(new common_1.BadRequestException('Invalid input'));
        expect(body).toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Invalid input',
            status: 400,
            path: '/test',
        });
        expect(typeof body.correlation_id).toBe('string');
        expect(typeof body.timestamp).toBe('string');
    });
    it('should produce standard shape for UnauthorizedException', () => {
        const body = invoke(new common_1.UnauthorizedException('Token expired'));
        expect(body).toMatchObject({
            code: 'UNAUTHORIZED',
            message: 'Token expired',
            status: 401,
        });
    });
    it('should produce standard shape for ForbiddenException', () => {
        const body = invoke(new common_1.ForbiddenException('Access denied'));
        expect(body).toMatchObject({
            code: 'FORBIDDEN',
            message: 'Access denied',
            status: 403,
        });
    });
    it('should produce standard shape for NotFoundException', () => {
        const body = invoke(new common_1.NotFoundException('Resource not found'));
        expect(body).toMatchObject({
            code: 'NOT_FOUND',
            message: 'Resource not found',
            status: 404,
        });
    });
    it('should produce standard shape for ConflictException', () => {
        const body = invoke(new common_1.ConflictException('Already exists'));
        expect(body).toMatchObject({
            code: 'CONFLICT',
            message: 'Already exists',
            status: 409,
        });
    });
    it('should produce standard shape for NotImplementedException', () => {
        const body = invoke(new common_1.NotImplementedException('Coming soon'));
        expect(body).toMatchObject({
            code: 'NOT_IMPLEMENTED',
            message: 'Coming soon',
            status: 501,
        });
    });
    it('should produce standard shape for InternalServerErrorException', () => {
        const body = invoke(new common_1.InternalServerErrorException('DB error'));
        expect(body).toMatchObject({
            code: 'INTERNAL_ERROR',
            message: 'DB error',
            status: 500,
        });
    });
    it('should produce standard shape for unknown Error', () => {
        const body = invoke(new Error('Something broke'));
        expect(body).toMatchObject({
            code: 'INTERNAL_ERROR',
            status: 500,
        });
        expect(body.message).toBe('Internal server error'); // generic, not leak
    });
    it('should include validation_errors for class-validator arrays', () => {
        const body = invoke(new common_1.BadRequestException(['email must be valid', 'password too short']));
        expect(body).toMatchObject({
            code: 'BAD_REQUEST',
            status: 400,
        });
        expect(body.details).toEqual({
            validation_errors: ['email must be valid', 'password too short'],
        });
    });
    it('should echo X-Request-Id from request header', () => {
        mockRequest.headers['x-request-id'] = 'client-trace-id-123';
        const body = invoke(new common_1.BadRequestException('test'));
        expect(body.correlation_id).toBe('client-trace-id-123');
        expect(mockResponse.setHeader).toHaveBeenCalledWith('X-Request-Id', 'client-trace-id-123');
    });
    it('should generate correlation_id if no header present', () => {
        const body = invoke(new common_1.BadRequestException('test'));
        expect(typeof body.correlation_id).toBe('string');
        expect(body.correlation_id.length).toBeGreaterThan(0);
    });
    it('should set X-Request-Id response header on all errors', () => {
        invoke(new common_1.NotFoundException('test'));
        expect(mockResponse.setHeader).toHaveBeenCalledWith('X-Request-Id', expect.any(String));
    });
});
