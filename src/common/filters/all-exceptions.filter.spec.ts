import { AllExceptionsFilter } from './all-exceptions.filter';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
  NotImplementedException,
} from '@nestjs/common';
import { ArgumentsHost } from '@nestjs/common';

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
  let filter: AllExceptionsFilter;
  let mockResponse: any;
  let mockRequest: any;
  let mockHost: ArgumentsHost;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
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
    } as unknown as ArgumentsHost;
  });

  const invoke = (exception: unknown) => {
    filter.catch(exception, mockHost);
    return mockResponse.json.mock.calls[0][0];
  };

  it('should produce standard shape for BadRequestException', () => {
    const body = invoke(new BadRequestException('Invalid input'));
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
    const body = invoke(new UnauthorizedException('Token expired'));
    expect(body).toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Token expired',
      status: 401,
    });
  });

  it('should produce standard shape for ForbiddenException', () => {
    const body = invoke(new ForbiddenException('Access denied'));
    expect(body).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Access denied',
      status: 403,
    });
  });

  it('should produce standard shape for NotFoundException', () => {
    const body = invoke(new NotFoundException('Resource not found'));
    expect(body).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Resource not found',
      status: 404,
    });
  });

  it('should produce standard shape for ConflictException', () => {
    const body = invoke(new ConflictException('Already exists'));
    expect(body).toMatchObject({
      code: 'CONFLICT',
      message: 'Already exists',
      status: 409,
    });
  });

  it('should produce standard shape for NotImplementedException', () => {
    const body = invoke(new NotImplementedException('Coming soon'));
    expect(body).toMatchObject({
      code: 'NOT_IMPLEMENTED',
      message: 'Coming soon',
      status: 501,
    });
  });

  it('should produce standard shape for InternalServerErrorException', () => {
    const body = invoke(new InternalServerErrorException('DB error'));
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

  it('preserves a domain error_code as the canonical response code', () => {
    expect(
      invoke(
        new NotFoundException({
          error_code: 'PATIENT_PROFILE_REQUIRED',
          message: 'Self patient profile not found',
        }),
      ),
    ).toMatchObject({
      code: 'PATIENT_PROFILE_REQUIRED',
      message: 'Self patient profile not found',
      status: 404,
    });
  });

  it('redacts ids and query values from the echoed request path', () => {
    (mockRequest as { url: string }).url =
      '/progress/share/view?share_code=123456&patient_id=11111111-1111-4111-8111-111111111111';
    const path = (
      invoke(new NotFoundException('missing')) as {
        path: unknown;
      }
    ).path;

    expect(path).toBe(
      '/progress/share/view?share_code=:value&patient_id=:value',
    );
    expect(path).not.toContain('123456');
    expect(path).not.toContain('11111111');
  });

  it('should include validation_errors for class-validator arrays', () => {
    const body = invoke(
      new BadRequestException(['email must be valid', 'password too short']),
    );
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
    const body = invoke(new BadRequestException('test'));
    expect(body.correlation_id).toBe('client-trace-id-123');
    expect(mockResponse.setHeader).toHaveBeenCalledWith(
      'X-Request-Id',
      'client-trace-id-123',
    );
  });

  it('should generate correlation_id if no header present', () => {
    const body = invoke(new BadRequestException('test'));
    expect(typeof body.correlation_id).toBe('string');
    expect(body.correlation_id.length).toBeGreaterThan(0);
  });

  it('should set X-Request-Id response header on all errors', () => {
    invoke(new NotFoundException('test'));
    expect(mockResponse.setHeader).toHaveBeenCalledWith(
      'X-Request-Id',
      expect.any(String),
    );
  });
});
