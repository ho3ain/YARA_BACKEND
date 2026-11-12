import { BadRequestException } from '@nestjs/common';

import { AdminOverviewTrendService } from './admin-overview-trend.service';

/**
 * DASHBOARD UPGRADE — unit gate of the trend layer (`GET /admin/overview/trend`).
 *
 * The contract under test: six REAL daily series, each = one aggregate
 * GROUP BY (mocked here), completed to a DENSE UTC-day series server-side
 * (zero on day gaps is completion of the aggregate, not fabrication), the
 * same inclusive range semantics as /admin/overview, and the OPS-102-style
 * MAX_RANGE_DAYS bound as a stable error code. The full-stack truth (series
 * == SQL GROUP BY over real rows) is proven by the live e2e script against a
 * real server + DB.
 */
describe('AdminOverviewTrendService (dashboard upgrade)', () => {
  /**
   * Builder mock: records select/where/andWhere/groupBy and answers
   * getRawMany with the configured per-day rows.
   */
  const mkRepo = (rawRows: Array<{ day: string; count: string }>) => {
    const calls: {
      select?: unknown[];
      where?: unknown[];
      groupBy?: unknown[];
    } = {};
    const builder: Record<string, jest.Mock> = {
      select: jest.fn().mockImplementation((...args) => {
        calls.select = args;
        return builder;
      }),
      addSelect: jest.fn().mockImplementation(() => builder),
      where: jest.fn().mockImplementation((...args) => {
        calls.where = args;
        return builder;
      }),
      andWhere: jest.fn().mockImplementation(() => builder),
      groupBy: jest.fn().mockImplementation((...args) => {
        calls.groupBy = args;
        return builder;
      }),
      getRawMany: jest.fn().mockResolvedValue(rawRows),
    };
    const repo = {
      createQueryBuilder: jest.fn().mockImplementation(() => builder),
      __calls: calls,
    };
    return repo;
  };

  const build = (
    rowsByRepo: Record<string, Array<{ day: string; count: string }>>,
  ) =>
    new AdminOverviewTrendService(
      mkRepo(rowsByRepo.users ?? []) as never,
      mkRepo(rowsByRepo.prescriptions ?? []) as never,
      mkRepo(rowsByRepo.refills ?? []) as never,
      mkRepo(rowsByRepo.conversations ?? []) as never,
      mkRepo(rowsByRepo.interactions ?? []) as never,
      mkRepo(rowsByRepo.connections ?? []) as never,
    );

  it('completes the server GROUP BY to a dense UTC-day series (gaps = real 0)', async () => {
    const service = build({
      users: [
        { day: '2026-08-01', count: '2' },
        { day: '2026-08-03', count: '5' },
      ],
    });
    const res = await service.trend({
      from: '2026-08-01T00:00:00Z',
      to: '2026-08-03T23:00:00Z',
    });

    // 2026-08-02 has no aggregate row → completed with 0, total stays exact.
    expect(res.series.user_registrations.days).toEqual([
      { day: '2026-08-01', count: 2 },
      { day: '2026-08-02', count: 0 },
      { day: '2026-08-03', count: 5 },
    ]);
    expect(res.series.user_registrations.total).toBe(7);

    // The other five series are present and honestly zero (real empty
    // aggregates → all-zero dense days — ZERO, not NOT_AVAILABLE).
    expect(Object.keys(res.series).sort()).toEqual([
      'connections',
      'content_interactions',
      'prescriptions',
      'refills',
      'support_tickets',
      'user_registrations',
    ]);
    for (const key of Object.keys(res.series)) {
      if (key === 'user_registrations') continue;
      expect(res.series[key].days).toHaveLength(3);
      expect(res.series[key].days.every((d) => d.count === 0)).toBe(true);
      expect(res.series[key].total).toBe(0);
    }
  });

  it('defaults the range to the last 30 days (dense 30/31 days is derived, not fixed a priori)', async () => {
    const res = await build({}).trend({});
    const from = new Date(res.range.from).getTime();
    const to = new Date(res.range.to).getTime();
    expect((to - from) / (24 * 60 * 60 * 1000)).toBeCloseTo(30, 5);
    expect(res.series.user_registrations.days.length).toBeGreaterThanOrEqual(
      30,
    );
    expect(res.series.user_registrations.days.length).toBeLessThanOrEqual(31);
  });

  it('buckets by UTC calendar day and keeps the range inclusive on both ends', async () => {
    const service = build({
      users: [{ day: '2026-08-01', count: '1' }],
    });
    const usersRepo = service['users'];
    const res = await service.trend({
      from: '2026-08-01T00:00:00Z',
      to: '2026-08-01T23:59:59Z',
    });

    const qb = (usersRepo.createQueryBuilder as jest.Mock).mock.results[0]
      .value;
    expect(qb.where).toHaveBeenCalledWith('u.created_at >= :from', {
      from: new Date('2026-08-01T00:00:00Z'),
    });
    expect(qb.andWhere).toHaveBeenCalledWith('u.created_at <= :to', {
      to: new Date('2026-08-01T23:59:59Z'),
    });
    expect(qb.groupBy).toHaveBeenCalledWith(
      "TO_CHAR(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')",
    );
    expect(res.series.user_registrations.days).toEqual([
      { day: '2026-08-01', count: 1 },
    ]);
  });

  it('support tickets trend: only real support conversations, soft-deleted excluded', async () => {
    const service = build({
      conversations: [{ day: '2026-08-02', count: '3' }],
    });
    await service.trend({
      from: '2026-08-01T00:00:00Z',
      to: '2026-08-03T00:00:00Z',
    });

    const qb = (service['conversations'].createQueryBuilder as jest.Mock).mock
      .results[0].value;
    expect(qb.where).toHaveBeenCalledWith('c.type = :type', {
      type: 'support_ticket',
    });
    expect(qb.andWhere).toHaveBeenCalledWith('c.deleted_at IS NULL');
  });

  it('content interactions trend aggregates the interaction COUNT column (SUM), not rows', async () => {
    const service = build({
      interactions: [{ day: '2026-08-02', count: '9' }],
    });
    await service.trend({
      from: '2026-08-01T00:00:00Z',
      to: '2026-08-03T00:00:00Z',
    });

    const qb = (service['interactions'].createQueryBuilder as jest.Mock).mock
      .results[0].value;
    expect(qb.select).toHaveBeenCalledWith(
      "TO_CHAR(ci.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')",
      'day',
    );
    expect(qb.addSelect).toHaveBeenCalledWith('SUM(ci.count)', 'count');
    expect((await qb.getRawMany())[0]).toEqual({
      day: '2026-08-02',
      count: '9',
    });
  });

  it('rejects an inverted range with the stable error code, not an empty answer', async () => {
    await expect(
      build({}).trend({
        from: '2026-09-10T00:00:00Z',
        to: '2026-08-01T00:00:00Z',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'OVERVIEW.TREND_RANGE_ORDER_INVALID' },
    });
  });

  it('rejects a range longer than 366 days (stable code, never silent truncation)', async () => {
    await expect(
      build({}).trend({
        from: '2024-01-01T00:00:00Z',
        to: '2026-09-01T00:00:00Z',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'OVERVIEW.TREND_RANGE_TOO_LONG' },
    });
    // and it is a BadRequestException (400)
    await expect(
      build({}).trend({
        from: '2024-01-01T00:00:00Z',
        to: '2026-09-01T00:00:00Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a 366-day span exactly (the bound is inclusive)', async () => {
    const res = await build({}).trend({
      from: '2025-08-23T00:00:00Z',
      to: '2026-08-23T00:00:00Z',
    });
    expect(res.series.user_registrations.days.length).toBe(366);
  });

  it('stamps generated_at (the trend layer’s last-updated)', async () => {
    const before = Date.now();
    const res = await build({}).trend({});
    const after = Date.now();
    const stamp = new Date(res.generated_at).getTime();
    expect(stamp).toBeGreaterThanOrEqual(before);
    expect(stamp).toBeLessThanOrEqual(after);
  });
});
