import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';

/**
 * DbContextMiddleware — compatibility shim, no database work.
 *
 * History: this middleware used to issue
 * `SELECT set_config('app.user_id', $1, true)` from the request pipeline. That
 * statement ran in autocommit on a connection borrowed from the pool, so the
 * transaction-local setting was discarded before any handler query executed and
 * RLS never saw an actor. It was a control that looked present and did nothing
 * (gap RLS-CTX-01, docs/security/care-circle-rls-assessment.md).
 *
 * The actor is now applied where it is actually provable:
 *   1. `RequestActorContextInterceptor` puts the verified `req.user.user_id`
 *      into AsyncLocalStorage for the request's async execution;
 *   2. `RlsContextService.withActor()` / `applyActor()` opens (or reuses) the
 *      transaction and issues `set_config(..., true)` on THAT connection before
 *      any protected statement runs.
 *
 * The class is kept so the module wiring and its contract stay stable, but it
 * performs no query and can never fail a request. A missing actor is detected
 * where the protected query runs, which is the only place the question can be
 * answered correctly.
 */
@Injectable()
export class DbContextMiddleware implements NestMiddleware {
  use(_req: Request, _res: Response, next: NextFunction): void {
    next();
  }
}
