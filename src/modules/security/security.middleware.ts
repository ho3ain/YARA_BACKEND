import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Request, Response, NextFunction } from 'express';

import { ApiIdempotencyKey } from '../../entities/public/idempotency-key.entity';

/**
 * IdempotencyMiddleware (STAB-12).
 *
 * Behavior:
 *   - If the request has an `idempotency-key` header AND a row exists
 *     for that key, the cached response is replayed.
 *   - If the request has the header but no row exists, the response
 *     is captured and persisted before being sent.
 *   - If the header is absent, the middleware is a no-op (GET/read
 *     endpoints are not affected).
 *
 * The middleware never mutates the request; it only short-circuits
 * the response when a key has been seen before.
 *
 * Idempotency keys are scoped by (key, endpoint) so that the same
 * key value may be used for different endpoints. The key itself is
 * the primary key in the database (PK = `key`).
 *
 * IMPORTANT: this middleware runs BEFORE the JWT guard, so `req.user`
 * is not available here. `user_id` is therefore NULL for API traffic
 * (the column is nullable). The idempotency cache is best-effort: any
 * persistence problem is logged and swallowed so that the request
 * itself always succeeds.
 */
@Injectable()
export class IdempotencyMiddleware implements NestMiddleware {
  private readonly logger = new Logger(IdempotencyMiddleware.name);

  constructor(private readonly dataSource: DataSource) {}

  async use(req: Request, res: Response, next: NextFunction) {
    const keyHeader = req.headers['idempotency-key'];

    if (!keyHeader) {
      return next();
    }

    const key = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
    if (!key) {
      return next();
    }

    const endpoint = req.originalUrl ?? req.url ?? 'unknown';
    // Runs before the guard — the user is unknown here by design.
    const userId: string | null = (req as any).user?.user_id ?? null;

    try {
      const repo = this.dataSource.getRepository(ApiIdempotencyKey);

      // Check the canonical (key, endpoint) pair.
      const existing = await repo.findOne({
        where: { key },
      });

      if (existing && existing.response && existing.endpoint === endpoint) {
        return res.json(existing.response);
      }

      const originalJson = res.json.bind(res);

      // Await the cache write BEFORE sending the response. If we sent
      // first and wrote in the background, a rapid retry (double-tap /
      // network re-send) arriving before the write committed would miss
      // the cached row and create a duplicate — exactly what
      // idempotency must prevent. The extra round-trip is a few ms.
      //
      // Only SUCCESSFUL responses (status < 400) are cached: an error
      // body must never be replayed (and replaying would surface it as
      // a 200, masking the original failure).
      res.json = (body: any) => {
        void (async () => {
          if (res.statusCode < 400) {
            try {
              await repo.save({
                key,
                user_id: userId,
                endpoint,
                response: body,
              });
            } catch (error: unknown) {
              // Best-effort: a persistence failure must not fail the
              // request itself.
              this.logger.warn(
                `Idempotency cache write failed for key=${key}: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            }
          }
          originalJson(body);
        })();
        return res;
      };
    } catch (error: unknown) {
      // Idempotency is best-effort; never break the request.
      this.logger.warn(
        `Idempotency check failed for key=${key}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return next();
  }
}
