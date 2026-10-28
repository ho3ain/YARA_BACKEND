import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';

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
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    // Extract correlation ID from header (set by RequestIdMiddleware)
    // or generate a new one if not present.
    const correlationId =
      (request.headers['x-request-id'] as string) ||
      (request.headers['x-correlation-id'] as string) ||
      randomUUID();

    const { status, code, message, details } = this.mapException(exception);
    const safePath = this.safeRequestTarget(request.url);

    // Log only 5xx (server errors). 4xx is normal client behavior.
    if (status >= 500) {
      const stack = exception instanceof Error ? exception.stack : undefined;
      this.logger.error(
        `[${correlationId}] ${request.method} ${safePath} -> ${status} ${code}: ${message}`,
        stack,
      );
    } else {
      this.logger.warn(
        `[${correlationId}] ${request.method} ${safePath} -> ${status} ${code}: ${message}`,
      );
    }

    // Always include X-Request-Id in the response.
    response.setHeader('X-Request-Id', correlationId);

    const body: Record<string, unknown> = {
      code,
      message,
      status,
      correlation_id: correlationId,
      path: safePath,
      timestamp: new Date().toISOString(),
    };
    if (details !== undefined) {
      // A module that hands back `details: [blockers]` should reach the client as
      // `details: [blockers]`, not as `details: { details: [...] }`.
      const inner = details as Record<string, unknown>;
      body.details =
        typeof inner === 'object' &&
        inner !== null &&
        !Array.isArray(inner) &&
        Object.keys(inner).length === 1 &&
        'details' in inner
          ? inner.details
          : inner;
    }

    response.status(status).json(body);
  }

  /**
   * Reduce a raw request target to a route template before it is logged or
   * echoed in an error body. Query values can contain share codes, patient
   * ids and health dates; correlation_id is the supported way to trace the
   * exact server-side request, so diagnostics only need path shape + keys.
   */
  private safeRequestTarget(rawUrl: string | undefined): string {
    const target = rawUrl ?? '';
    const [pathPart = '', queryPart = ''] = target.split(/[?#]/, 2);
    const path = pathPart
      .split('/')
      .map((segment) => {
        if (!segment) return segment;
        let decoded = segment;
        try {
          decoded = decodeURIComponent(segment);
        } catch {
          // Classification can proceed on the encoded segment.
        }
        if (
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            decoded,
          ) ||
          /^\d+$/.test(decoded) ||
          /^local[-:]/i.test(decoded) ||
          (decoded.length >= 32 && /^[A-Za-z0-9_-]+$/.test(decoded))
        ) {
          return ':id';
        }
        return segment;
      })
      .join('/');

    if (!queryPart) return path;
    const keys = [...new Set([...new URLSearchParams(queryPart).keys()])];
    return keys.length
      ? `${path}?${keys.map((key) => `${encodeURIComponent(key)}=:value`).join('&')}`
      : path;
  }

  /**
   * Map any exception to a (status, code, message, details) tuple.
   * `code` is a stable, machine-readable identifier; `message` is
   * human-readable and may change between versions.
   */
  private mapException(exception: unknown): {
    status: number;
    code: string;
    message: string;
    details?: unknown;
  } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const res = exception.getResponse();
      const { code, message, details } = this.normalizeHttpResponse(
        res,
        status,
      );
      return { status, code, message, details };
    }

    if (exception instanceof Error) {
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    };
  }

  /**
   * Normalize the response from `HttpException.getResponse()`.
   * NestJS default: string (message only) or { statusCode, message, error }.
   */
  private normalizeHttpResponse(
    res: string | object,
    status: number,
  ): { code: string; message: string; details?: unknown } {
    if (typeof res === 'string') {
      return {
        code: this.statusToCode(status),
        message: res,
      };
    }

    const obj = res as Record<string, unknown>;
    const message =
      (typeof obj.message === 'string' ? obj.message : null) ||
      this.statusToMessage(status);
    const details = this.extractDetails(obj);
    // Modules report a machine-readable `error_code` next to the human message
    // (e.g. `STATUS_TRANSITION_NOT_ALLOWED`). The documented contract of this
    // filter is that `code` is that stable identifier, so it has to survive the
    // mapping — an admin panel switching on a rejected publish reason cannot read
    // `CONFLICT`.
    const domainCode =
      (typeof obj.error_code === 'string' && obj.error_code) ||
      (typeof obj.code === 'string' && obj.code) ||
      null;

    return {
      code: domainCode || this.statusToCode(status),
      message,
      details: Object.keys(details).length > 0 ? details : undefined,
    };
  }

  private extractDetails(
    obj: Record<string, unknown>,
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    // class-validator returns array of error messages
    if (Array.isArray(obj.message)) {
      result.validation_errors = obj.message;
    }
    // Custom error code if provided
    if (
      typeof obj.code === 'string' &&
      obj.code !== this.statusToCode(obj.status as number)
    ) {
      result.code = obj.code;
    }
    // A module that carries its own payload next to the message — the publish gate
    // hands back the list of blockers, for instance — must not have it dropped by the
    // standardisation, because that payload is the reason the client shows the
    // reviewer. A list or a scalar keeps the `details` name; an object is merged, so
    // a module that already used `details` does not end up nested inside `details`.
    if (obj.details !== undefined) {
      const own = obj.details as unknown;
      if (own && typeof own === 'object' && !Array.isArray(own)) {
        Object.assign(result, own as Record<string, unknown>);
      } else {
        result.details = own;
      }
    }
    for (const [key, value] of Object.entries(obj)) {
      if (
        [
          'statusCode',
          'status',
          'message',
          'error',
          'code',
          'error_code',
          'details',
        ].includes(key)
      ) {
        continue;
      }
      result[key] = value;
    }
    return result;
  }

  private statusToCode(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'UNPROCESSABLE_ENTITY';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'TOO_MANY_REQUESTS';
      case HttpStatus.NOT_IMPLEMENTED:
        return 'NOT_IMPLEMENTED';
      case HttpStatus.SERVICE_UNAVAILABLE:
        return 'SERVICE_UNAVAILABLE';
      case HttpStatus.INTERNAL_SERVER_ERROR:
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

  private statusToMessage(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'Bad request';
      case HttpStatus.UNAUTHORIZED:
        return 'Unauthorized';
      case HttpStatus.FORBIDDEN:
        return 'Forbidden';
      case HttpStatus.NOT_FOUND:
        return 'Not found';
      case HttpStatus.CONFLICT:
        return 'Conflict';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'Unprocessable entity';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'Too many requests';
      case HttpStatus.NOT_IMPLEMENTED:
        return 'Not implemented';
      case HttpStatus.SERVICE_UNAVAILABLE:
        return 'Service unavailable';
      case HttpStatus.INTERNAL_SERVER_ERROR:
        return 'Internal server error';
      default:
        return 'Error';
    }
  }
}
