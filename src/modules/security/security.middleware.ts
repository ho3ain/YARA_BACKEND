import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { DataSource } from 'typeorm';

/**
 * Legacy pre-guard response cache is retired. Neither an upstream req.user
 * nor a matching cache owner proves resource authorization, and this layer
 * cannot atomically couple its cache write to a domain mutation.
 *
 * This is deliberately a pass-through, NOT an idempotency implementation.
 * Domain services must implement authenticated, authorized transactional
 * deduplication before their endpoints can be considered retry-safe.
 * The DataSource argument is retained for existing Nest wiring compatibility.
 */
@Injectable()
export class IdempotencyMiddleware implements NestMiddleware {
  constructor(dataSource: DataSource) {
    void dataSource;
  }

  use(_req: Request, _res: Response, next: NextFunction): void {
    next();
  }
}
