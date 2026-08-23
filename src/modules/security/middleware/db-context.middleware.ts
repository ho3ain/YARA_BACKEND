import { Injectable, NestMiddleware } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Request, Response, NextFunction } from 'express';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

type AuthenticatedRequest = Request & { user?: AuthenticatedUser };

@Injectable()
export class DbContextMiddleware implements NestMiddleware {
  constructor(private readonly dataSource: DataSource) {}

  async use(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
    const actorUserId = req.user?.user_id;

    if (actorUserId) {
      await this.dataSource.query(
        `SELECT set_config('app.user_id', $1, true)`,
        [actorUserId],
      );
    }

    next();
  }
}
