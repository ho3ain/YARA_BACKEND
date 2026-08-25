import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'crypto';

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
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const headerValue =
      (req.headers['x-request-id'] as string) ||
      (req.headers['x-correlation-id'] as string);
    const id = headerValue || randomUUID();

    // Attach to request for downstream code (e.g. services, error filter).
    (req as Request & { id?: string }).id = id;

    // Echo back to client.
    res.setHeader('X-Request-Id', id);

    next();
  }
}
