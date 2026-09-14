import { BadRequestException } from '@nestjs/common';

import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminAnalyticsQueryDto } from '../dtos/admin-analytics.dto';

/**
 * OPS-102 unit gate: wiring, range semantics, dense-trend completion and the
 * aggregate-only shape. The full-stack truth (API == independent SQL SELECT
 * over real rows, 403 path) is proven by test/admin-analytics.e2e-spec.ts.
 */
describe('AdminAnalyticsService (OPS-102)', () => {
  const mkRepo = (statusRows: unknown, dayRows: unknown) => {
    // The service calls the builder twice (by-status then by-day); the queue
    // must span BOTH builder instances, so it lives on the repo, not the qb.
    let call = 0;
    return {
      createQueryBuilder: jest.fn().mockImplementation(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockImplementation(() => {
          call += 1;
          return Promise.resolve(call === 1 ? statusRows : dayRows);
        }),
      })),
    };
  };

  const build = (overrides: Record<string, unknown> = {}) =>
    new AdminAnalyticsService(
      (overrides.conversations ?? mkRepo([], [])) as never,
      (overrides.refills ?? mkRepo([], [])) as never,
      (overrides.interactions ?? mkRepo([], [])) as never,
    );

  it('maps raw string aggregates to numbers and derives total (support)', async () => {
    const conversations = mkRepo(
      [
        { key: 'NEW', count: '2' },
        { key: 'OPEN', count: '10' },
      ],
      [{ day: '2026-09-13', count: '12' }],
    );
    const service = build({ conversations });
    const dto: AdminAnalyticsQueryDto = {
      workspace: 'support',
      from: '2026-09-13T00:00:00Z',
      to: '2026-09-13T23:59:59Z',
    };
    const res = await service.summary(dto);
    expect(res.workspace).toBe('support');
    expect(res.by_status).toEqual([
      { key: 'OPEN', count: 10 },
      { key: 'NEW', count: 2 },
    ]);
    expect(res.total).toBe(12);
    // Dense series: exactly one day bucket, and its count matches the GROUP BY.
    expect(res.trend).toEqual([{ day: '2026-09-13', count: 12 }]);
  });

  it('zero-fills trend days that the GROUP BY has no row for (documented completion)', async () => {
    const conversations = mkRepo(
      [{ key: 'NEW', count: '1' }],
      [{ day: '2026-09-12', count: '1' }],
    );
    const service = build({ conversations });
    const res = await service.summary({
      workspace: 'support',
      from: '2026-09-11T10:00:00Z',
      to: '2026-09-13T10:00:00Z',
    });
    expect(res.trend).toEqual([
      { day: '2026-09-11', count: 0 },
      { day: '2026-09-12', count: 1 },
      { day: '2026-09-13', count: 0 },
    ]);
  });

  it('aggregates content engagement as SUM(count) per kind, server-side', async () => {
    const interactions = mkRepo(
      [{ key: 'OPEN', count: '7' }],
      [{ day: '2026-09-13', count: '7' }],
    );
    const service = build({ interactions });
    const res = await service.summary({
      workspace: 'content',
      from: '2026-09-13T00:00:00Z',
      to: '2026-09-13T00:00:00Z',
    });
    expect(res.total).toBe(7);
    expect(res.by_status).toEqual([{ key: 'OPEN', count: 7 }]);
    // GROUP BY happened in SQL (builder used), not in memory.
    expect(interactions.createQueryBuilder).toHaveBeenCalledTimes(2);
  });

  it('rejects from > to with the stable code', async () => {
    const service = build();
    await expect(
      service.summary({
        workspace: 'support',
        from: '2026-09-14T00:00:00Z',
        to: '2026-09-13T00:00:00Z',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'ANALYTICS.RANGE_ORDER_INVALID' },
    });
  });

  it('rejects ranges beyond the 366-day bound with the stable code', async () => {
    const service = build();
    await expect(
      service.summary({
        workspace: 'pharmacy',
        from: '2020-01-01T00:00:00Z',
        to: '2026-09-14T00:00:00Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.summary({
        workspace: 'pharmacy',
        from: '2020-01-01T00:00:00Z',
        to: '2026-09-14T00:00:00Z',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'ANALYTICS.RANGE_TOO_LONG' },
    });
  });

  it('never selects identifying columns (aggregate-only response keys)', async () => {
    const conversations = mkRepo(
      [{ key: 'OPEN', count: '1' }],
      [{ day: '2026-09-13', count: '1' }],
    );
    const service = build({ conversations });
    const res = await service.summary({
      workspace: 'support',
      from: '2026-09-13T00:00:00Z',
      to: '2026-09-13T00:00:00Z',
    });
    expect(Object.keys(res)).toEqual([
      'workspace',
      'range',
      'total',
      'by_status',
      'trend',
    ]);
    expect(JSON.stringify(res)).not.toMatch(
      /user_id|patient_id|organization_id|phone|email/i,
    );
  });
});
