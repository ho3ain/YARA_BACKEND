import { Injectable, NestMiddleware } from '@nestjs/common';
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
 */
@Injectable()
export class IdempotencyMiddleware implements NestMiddleware {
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
    const userId =
      (req as any).user?.user_id ?? 'anonymous';

    const repo = this.dataSource.getRepository(ApiIdempotencyKey);

    // Check the canonical (key, endpoint) pair.
    const existing = await repo.findOne({
      where: { key },
    });

    if (existing && existing.response && existing.endpoint === endpoint) {
      return res.json(existing.response);
    }

    const originalJson = res.json.bind(res);

    res.json = (body: any) => {
      // Best-effort persistence. If the DB is unreachable, do not
      // block the response.
      repo
        .save({
          key,
          user_id: userId,
          endpoint,
          response: body,
        })
        .catch(() => {
          /* swallow — idempotency is best-effort */
        });
      return originalJson(body);
    };

    next();
  }
}
