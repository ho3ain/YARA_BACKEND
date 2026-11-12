import { BadRequestException } from '@nestjs/common';

import { AdminOverviewService } from './admin-overview.service';

/**
 * OPS-030 unit gate: the aggregate wiring, range semantics and the doctor
 * definition. The full-stack truth (KPI == SQL count over real rows, 403
 * paths) is proven by scripts/ops-030-e2e.mjs against a real server + DB.
 *
 * DASHBOARD UPGRADE additions: the previous-equivalent-window comparison
 * (half-open at `from`, honest percent only when the previous window is
 * non-empty) and the Attention Center counts (real pending rows per source).
 */
describe('AdminOverviewService (OPS-030)', () => {
  const countAnswers: Record<string, number> = {};
  const mkRepo = (key: string, extra: Record<string, unknown> = {}) => ({
    count: jest.fn().mockImplementation(async () => countAnswers[key] ?? 0),
    createQueryBuilder: jest.fn().mockImplementation(() => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(countAnswers[`${key}:qb`] ?? 0),
    })),
    ...extra,
  });

  /** Builder that answers the current-window and previous-window counts by
   *  the bound parameter names (`from` vs `prevFrom`). */
  const mkUsersBuilder = (current: number, previous: number) => {
    const builder: Record<string, jest.Mock> = {
      where: jest
        .fn()
        .mockImplementation((_sql: string, params: Record<string, Date>) => {
          (builder as unknown as { __call: number }).__call =
            'prevFrom' in params ? 2 : 1;
          return builder;
        }),
      andWhere: jest.fn().mockImplementation(() => builder),
      getCount: jest
        .fn()
        .mockImplementation(async () =>
          (builder as unknown as { __call: number }).__call === 2
            ? previous
            : current,
        ),
    };
    return builder;
  };

  const build = () => {
    countAnswers['users'] = 120;
    countAnswers['usersActive'] = 100;
    countAnswers['usersNew:qb'] = 7;
    countAnswers['usersNewPrevious:qb'] = 5;
    countAnswers['articles'] = 11;
    countAnswers['articlesScheduled'] = 4;
    countAnswers['refills'] = 3;
    countAnswers['pharmacies'] = 9;
    countAnswers['doctors:qb'] = 6;
    countAnswers['doctorsPending'] = 2;
    countAnswers['pharmaciesPending'] = 1;
    countAnswers['supportPending:qb'] = 4;

    const usersRepo = mkRepo('users');
    usersRepo.count.mockImplementation(
      async (args?: { where?: { status?: string } }) =>
        args?.where?.status === 'active'
          ? countAnswers['usersActive']
          : countAnswers['users'],
    );
    usersRepo.createQueryBuilder.mockImplementation(() => mkUsersBuilder(7, 5));

    const articlesRepo = mkRepo('articles');
    articlesRepo.count.mockImplementation(
      async (args?: { where?: { status?: string } }) =>
        args?.where?.status === 'SCHEDULED'
          ? countAnswers['articlesScheduled']
          : countAnswers['articles'],
    );

    const refillsRepo = mkRepo('refills');
    const pharmaciesRepo = mkRepo('pharmacies');
    pharmaciesRepo.count.mockImplementation(
      async (args?: { where?: Record<string, unknown> }) =>
        args?.where && 'is_active' in args.where
          ? countAnswers['pharmacies']
          : countAnswers['pharmaciesPending'],
    );
    const doctorsRepo = mkRepo('doctors');
    doctorsRepo.count.mockImplementation(
      async () => countAnswers['doctorsPending'],
    );

    const conversationsRepo = mkRepo('conversations');
    conversationsRepo.createQueryBuilder.mockImplementation(() => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(countAnswers['supportPending:qb']),
    }));

    return new AdminOverviewService(
      usersRepo as never,
      articlesRepo as never,
      refillsRepo as never,
      pharmaciesRepo as never,
      doctorsRepo as never,
      conversationsRepo as never,
    );
  };

  it('returns every KPI from its own aggregate — never a fabricated number', async () => {
    const res = await build().overview({});

    expect(res.users).toMatchObject({
      total: 120,
      active: 100,
      new_in_range: 7,
    });
    expect(res.content).toEqual({ published: 11, scheduled: 4 });
    expect(res.refills).toEqual({ pending: 3 });
    expect(res.pharmacies).toEqual({ active: 9 });
    expect(res.doctors).toEqual({ active: 6 });
    expect(res.alerts).toEqual({ pending_verifications: 3 }); // 2 doctor + 1 pharmacy
  });

  it('defaults the range to the last 30 days and reports it explicitly', async () => {
    const res = await build().overview({});
    const from = new Date(res.users.range.from).getTime();
    const to = new Date(res.users.range.to).getTime();
    const days = (to - from) / (24 * 60 * 60 * 1000);

    expect(days).toBeCloseTo(30, 5);
    expect(to).toBeLessThanOrEqual(Date.now());
  });

  it('honours an explicit inclusive [from, to] range', async () => {
    const service = build();
    const spy = service['users'].createQueryBuilder as jest.Mock;
    await service.overview({
      from: '2026-08-01T00:00:00Z',
      to: '2026-08-31T23:59:59Z',
    });

    const qb = spy.mock.results[0].value;
    expect(qb.where).toHaveBeenCalledWith('u.created_at >= :from', {
      from: new Date('2026-08-01T00:00:00Z'),
    });
    expect(qb.andWhere).toHaveBeenCalledWith('u.created_at <= :to', {
      to: new Date('2026-08-31T23:59:59Z'),
    });
  });

  it('rejects an inverted range with 400 — never a silent empty answer', async () => {
    await expect(
      build().overview({
        from: '2026-09-10T00:00:00Z',
        to: '2026-08-01T00:00:00Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('compares new users against the previous equivalent window (half-open at from)', async () => {
    const service = build();
    const spy = service['users'].createQueryBuilder as jest.Mock;
    const res = await service.overview({
      from: '2026-08-01T00:00:00Z',
      to: '2026-08-31T00:00:00Z',
    });

    // Current window: inclusive both ends.
    const currentQb = spy.mock.results[0].value;
    expect(currentQb.where).toHaveBeenCalledWith('u.created_at >= :from', {
      from: new Date('2026-08-01T00:00:00Z'),
    });
    expect(currentQb.andWhere).toHaveBeenCalledWith('u.created_at <= :to', {
      to: new Date('2026-08-31T00:00:00Z'),
    });
    // Previous window: [from − duration, from) — half-open so `from` itself
    // is never counted in both windows.
    const prevQb = spy.mock.results[1].value;
    expect(prevQb.where).toHaveBeenCalledWith('u.created_at >= :prevFrom', {
      prevFrom: new Date('2026-07-02T00:00:00Z'),
    });
    expect(prevQb.andWhere).toHaveBeenCalledWith('u.created_at < :prevTo', {
      prevTo: new Date('2026-08-01T00:00:00Z'),
    });

    expect(res.users.new_in_previous_range).toBe(5);
    // 7 vs 5 → delta +2, +40.0%
    expect(res.users.change).toEqual({
      delta: 2,
      direction: 'up',
      percent: 40,
    });
  });

  it('omits the percent when the previous window is empty — no fabricated +∞%', async () => {
    const service = build();
    const spy = service['users'].createQueryBuilder as jest.Mock;
    spy.mockImplementation(() => mkUsersBuilder(7, 0));

    const res = await service.overview({});
    expect(res.users.new_in_previous_range).toBe(0);
    expect(res.users.change).toEqual({ delta: 7, direction: 'up' });
    expect(res.users.change.percent).toBeUndefined();
  });

  it('reports a down direction with the real negative percent', async () => {
    const service = build();
    const spy = service['users'].createQueryBuilder as jest.Mock;
    spy.mockImplementation(() => mkUsersBuilder(5, 7));

    const res = await service.overview({});
    expect(res.users.change).toEqual({
      delta: -2,
      direction: 'down',
      percent: -28.6,
    });
  });

  it('reports a flat direction when both windows are equal', async () => {
    const service = build();
    const spy = service['users'].createQueryBuilder as jest.Mock;
    spy.mockImplementation(() => mkUsersBuilder(5, 5));

    const res = await service.overview({});
    expect(res.users.change).toEqual({
      delta: 0,
      direction: 'flat',
      percent: 0,
    });
  });

  it('Attention Center: every count comes from its real pending aggregate', async () => {
    const service = build();
    const conversationsSpy = service['conversations']
      .createQueryBuilder as jest.Mock;
    const res = await service.overview({});

    expect(res.attention).toEqual({
      pending_doctor_verifications: 2,
      pending_pharmacy_verifications: 1,
      pending_refills: 3,
      pending_support_tickets: 4,
    });

    // The support count uses the entity's open vocabulary + soft-delete filter.
    const qb = conversationsSpy.mock.results[0].value;
    expect(qb.where).toHaveBeenCalledWith('c.type = :type', {
      type: 'support_ticket',
    });
    expect(qb.andWhere).toHaveBeenCalledWith('c.status IN (:...open)', {
      open: ['NEW', 'OPEN', 'IN_PROGRESS', 'WAITING_USER'],
    });
    expect(qb.andWhere).toHaveBeenCalledWith('c.deleted_at IS NULL');
  });

  it('stamps generated_at with the server clock (the dashboard’s last-updated)', async () => {
    const before = Date.now();
    const res = await build().overview({});
    const after = Date.now();

    const stamp = new Date(res.generated_at).getTime();
    expect(stamp).toBeGreaterThanOrEqual(before);
    expect(stamp).toBeLessThanOrEqual(after);
  });
});
