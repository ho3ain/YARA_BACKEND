import { Injectable, NestMiddleware } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Request, Response, NextFunction } from 'express';

@Injectable()
export class DbContextMiddleware implements NestMiddleware {
  constructor(private readonly dataSource: DataSource) {}

  async use(req: Request, res: Response, next: NextFunction) {
    const userId = (req as any).user?.id;
    const caregiverId = (req as any).user?.caregiver_id;

    if (userId) {
      await this.dataSource.query(
        `SELECT set_config('app.user_id', $1, true)`,
        [userId],
      );
    }

    if (caregiverId) {
      await this.dataSource.query(
        `SELECT set_config('app.caregiver_id', $1, true)`,
        [caregiverId],
      );
    }

    next();
  }
}
