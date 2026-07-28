import { Injectable, NestMiddleware } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Request, Response, NextFunction } from 'express';

import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';

@Injectable()
export class IdempotencyMiddleware implements NestMiddleware {
  constructor(private readonly dataSource: DataSource) {}

  async use(req: Request, res: Response, next: NextFunction) {
    const keyHeader = req.headers['idempotency-key'];

    if (!keyHeader) {
      return next();
    }

    const key = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;

    const repo = this.dataSource.getRepository(ApiIdempotencyKey);

    const existing = await repo.findOne({
      where: { key },
    });

    if (existing?.response) {
      return res.json(existing.response);
    }

    const originalJson = res.json.bind(res);

    res.json = (body: any) => {
      repo
        .save({
          key,
          user_id: (req as any).user?.user_id,
          endpoint: req.originalUrl,
          response: body,
        })
        .catch(() => {});

      return originalJson(body);
    };

    next();
  }
}
