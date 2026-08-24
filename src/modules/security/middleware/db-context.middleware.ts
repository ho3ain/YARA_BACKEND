import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Request, Response, NextFunction } from 'express';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

type AuthenticatedRequest = Request & { user?: AuthenticatedUser };

/**
 * DbContextMiddleware (DBCONN-03, P2 hardening).
 *
 * Sets the PostgreSQL session variable `app.user_id` to the
 * authenticated actor's user_id, so that RLS policies can scope
 * queries to the current user.
 *
 * Failure mode (Phase 2 / DBCONN-03):
 *   - The `SELECT set_config(...)` call is best-effort. If the DB
 *     is unreachable, the error is logged at `warn` level and the
 *     request is allowed to proceed WITHOUT the session variable.
 *   - This is acceptable because:
 *       a) RLS is defense-in-depth (per Epic 1-11 contract).
 *       b) Application-layer authorization (PatientAccessService,
 *          RolesGuard) is the primary boundary.
 *       c) The DB is required for the actual query anyway, so a
 *          later query failure will surface the same error.
 *   - If a stricter mode is required, set
 *     `DB_CONTEXT_REQUIRED=true` in env to throw on failure.
 */
@Injectable()
export class DbContextMiddleware implements NestMiddleware {
  private readonly logger = new Logger(DbContextMiddleware.name);
  private readonly required =
    (process.env.DB_CONTEXT_REQUIRED ?? 'false') === 'true';

  constructor(private readonly dataSource: DataSource) {}

  async use(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
    const actorUserId = req.user?.user_id;

    if (actorUserId) {
      try {
        await this.dataSource.query(
          `SELECT set_config('app.user_id', $1, true)`,
          [actorUserId],
        );
      } catch (err) {
        const msg = (err as Error).message;
        if (this.required) {
          // Strict mode: refuse to proceed without DB context.
          this.logger.error(
            `DB context set_config failed (strict mode): ${msg}`,
          );
          next(err as Error);
          return;
        }
        // Default mode: log and continue. RLS will fall back to
        // session-less behaviour, but app-layer auth still applies.
        this.logger.warn(
          `DB context set_config failed (continuing without): ${msg}`,
        );
      }
    }

    next();
  }
}
