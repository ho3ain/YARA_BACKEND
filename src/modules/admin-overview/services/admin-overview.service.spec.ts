import { BadRequestException } from '@nestjs/common';

import { AdminOverviewService } from './admin-overview.service';

/**
 * OPS-030 unit gate: the aggregate wiring, range semantics and the doctor
 * definition. The full-stack truth (KPI == SQL count over real rows, 403
 * paths) is proven by scripts/ops-030-e2e.mjs against a real server + DB.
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

  const build = () => {
    countAnswers['users'] = 120;
    countAnswers['usersActive'] = 100;
    countAnswers['usersNew:qb'] = 7;
    countAnswers['articles'] = 11;
    countAnswers['articlesScheduled'] = 4;
    countAnswers['refills'] = 3;
    countAnswers['pharmacies'] = 9;
    countAnswers['doctors:qb'] = 6;
    countAnswers['doctorsPending'] = 2;
    countAnswers['pharmaciesPending'] = 1;

    const usersRepo = mkRepo('users');
    usersRepo.count.mockImplementation(async (args?: { where?: { status?: string } }) =>
      args?.where?.status === 'active' ? countAnswers['usersActive'] : countAnswers['users'],
    );
    usersRepo.createQueryBuilder.mockImplementation(() => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(countAnswers['usersNew:qb']),
    }));

    const articlesRepo = mkRepo('articles');
    articlesRepo.count.mockImplementation(async (args?: { where?: { status?: string } }) =>
      args?.where?.status === 'SCHEDULED'
        ? countAnswers['articlesScheduled']
        : countAnswers['articles'],
    );

    const refillsRepo = mkRepo('refills');
    const pharmaciesRepo = mkRepo('pharmacies');
    pharmaciesRepo.count.mockImplementation(async (args?: { where?: Record<string, unknown> }) =>
      args?.where && 'is_active' in args.where
        ? countAnswers['pharmacies']
        : countAnswers['pharmaciesPending'],
    );
    const doctorsRepo = mkRepo('doctors');
    doctorsRepo.count.mockImplementation(async () => countAnswers['doctorsPending']);

    return new AdminOverviewService(
      usersRepo as never,
      articlesRepo as never,
      refillsRepo as never,
      pharmaciesRepo as never,
      doctorsRepo as never,
    );
  };

  it('returns every KPI from its own aggregate — never a fabricated number', async () => {
    const res = await build().overview({});

    expect(res.users).toMatchObject({ total: 120, active: 100, new_in_range: 7 });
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
    await service.overview({ from: '2026-08-01T00:00:00Z', to: '2026-08-31T23:59:59Z' });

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
      build().overview({ from: '2026-09-10T00:00:00Z', to: '2026-08-01T00:00:00Z' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
