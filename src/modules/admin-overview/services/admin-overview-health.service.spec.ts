import { AdminOverviewHealthService } from './admin-overview-health.service';

/**
 * DASHBOARD UPGRADE — unit gate of the platform-health layer
 * (`GET /admin/overview/health`).
 *
 * The contract under test: every check measures something real (self-report
 * for the API, a live SELECT 1 for the database, a real PING for Redis when
 * configured, real BullMQ job counts, real notification-attempt aggregates),
 * unconfigured capabilities are reported as NOT_AVAILABLE — and NEVER as a
 * guessed HEALTHY — and failures surface as UNHEALTHY with the error.
 */
jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('bullmq', () => ({
  Queue: jest.fn(),
}));

import Redis from 'ioredis';
import { Queue } from 'bullmq';

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

describe('AdminOverviewHealthService (dashboard upgrade)', () => {
  let dataSource: { query: jest.Mock };
  let attempts: { createQueryBuilder: jest.Mock };

  const setNotificationCounts = (
    total: number,
    failed: number,
    dead: number,
  ) => {
    let call = 0;
    attempts.createQueryBuilder.mockImplementation(() => {
      const current = call++;
      const builder: Record<string, jest.Mock> = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getCount: jest
          .fn()
          .mockImplementation(async () => [total, failed, dead][current] ?? 0),
      };
      return builder;
    });
  };

  beforeEach(() => {
    delete process.env.REDIS_HOST;
    delete process.env.REDIS_PORT;
    (Redis as unknown as jest.Mock).mockReset();
    (Queue as unknown as jest.Mock).mockReset();
    dataSource = { query: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
    attempts = { createQueryBuilder: jest.fn() };
    setNotificationCounts(12, 0, 0);
  });

  afterEach(() => {
    delete process.env.REDIS_HOST;
    delete process.env.REDIS_PORT;
  });

  const build = () =>
    new AdminOverviewHealthService(dataSource as any, attempts as any);

  it('reports the API as HEALTHY by self-report — answering IS the proof', async () => {
    const res = await build().health();
    expect(res.checks.api.status).toBe('HEALTHY');
    expect(res.checks.api.note).toMatch(/self-report/i);
  });

  it('database: HEALTHY through a real SELECT 1 with the measured latency', async () => {
    const res = await build().health();
    expect(dataSource.query).toHaveBeenCalledWith('SELECT 1');
    expect(res.checks.database.status).toBe('HEALTHY');
    expect(typeof res.checks.database.latency_ms).toBe('number');
  });

  it('database: UNHEALTHY with the error when the ping throws', async () => {
    dataSource.query.mockRejectedValue(new Error('connection refused'));
    const res = await build().health();
    expect(res.checks.database.status).toBe('UNHEALTHY');
    expect(res.checks.database.error).toBe('connection refused');
  });

  it('redis: NOT_AVAILABLE when REDIS_HOST is unset — never a guessed HEALTHY', async () => {
    const res = await build().health();
    expect(res.checks.redis.status).toBe('NOT_AVAILABLE');
    expect(res.checks.redis.reason).toMatch(/REDIS_HOST is not configured/);
    expect(Redis).not.toHaveBeenCalled();
  });

  it('background_jobs: NOT_AVAILABLE when REDIS_HOST is unset', async () => {
    const res = await build().health();
    expect(res.checks.background_jobs.status).toBe('NOT_AVAILABLE');
    expect(res.checks.background_jobs.reason).toMatch(
      /BullMQ queues are not wired/,
    );
    expect(Queue).not.toHaveBeenCalled();
  });

  it('redis: HEALTHY through a real PING when REDIS_HOST is configured', async () => {
    process.env.REDIS_HOST = 'redis.internal';
    process.env.REDIS_PORT = '6380';
    (Redis as unknown as jest.Mock).mockImplementation(() => ({
      ping: jest.fn().mockResolvedValue('PONG'),
      quit: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn(),
    }));

    const res = await build().health();

    expect(Redis).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'redis.internal', port: 6380 }),
    );
    expect(res.checks.redis.status).toBe('HEALTHY');
    expect(typeof res.checks.redis.latency_ms).toBe('number');
  });

  it('redis: UNHEALTHY when the PING fails or answers something else', async () => {
    process.env.REDIS_HOST = 'redis.internal';
    (Redis as unknown as jest.Mock).mockImplementation(() => ({
      ping: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      quit: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn(),
    }));

    const res = await build().health();
    expect(res.checks.redis.status).toBe('UNHEALTHY');
    expect(res.checks.redis.error).toBe('ECONNREFUSED');
  });

  it('background_jobs: real BullMQ counts; failed jobs escalate to ATTENTION', async () => {
    process.env.REDIS_HOST = 'redis.internal';
    (Queue as unknown as jest.Mock).mockImplementation((name: string) => ({
      name,
      getJobCounts: jest.fn().mockImplementation(async (...types: string[]) => {
        const counts: Record<string, number> = {
          'notification-queue': {
            failed: 2,
            waiting: 5,
            delayed: 0,
            active: 1,
          },
        }[name]!;
        const out: Record<string, number> = {};
        types.forEach((t) => (out[t] = counts[t] ?? 0));
        return out;
      }),
      close: jest.fn().mockResolvedValue(undefined),
    }));

    const res = await build().health();

    // Only the queue the app really registers is inspected.
    expect(Queue).toHaveBeenCalledTimes(1);
    expect(Queue).toHaveBeenCalledWith(
      'notification-queue',
      expect.objectContaining({ blockingConnection: false }),
    );
    expect(res.checks.background_jobs.status).toBe('ATTENTION');
    expect(res.checks.background_jobs.queues).toEqual([
      {
        name: 'notification-queue',
        failed: 2,
        waiting: 5,
        delayed: 0,
        active: 1,
      },
    ]);
  });

  it('background_jobs: HEALTHY when every queue reports zero failures', async () => {
    process.env.REDIS_HOST = 'redis.internal';
    (Queue as unknown as jest.Mock).mockImplementation((name: string) => ({
      name,
      getJobCounts: jest
        .fn()
        .mockResolvedValue({ failed: 0, waiting: 3, delayed: 0, active: 0 }),
      close: jest.fn().mockResolvedValue(undefined),
    }));

    const res = await build().health();
    expect(res.checks.background_jobs.status).toBe('HEALTHY');
  });

  it('notifications: real 24h attempt aggregates; failures escalate to ATTENTION', async () => {
    setNotificationCounts(50, 4, 1);
    const res = await build().health();

    expect(res.checks.notifications).toEqual({
      status: 'ATTENTION',
      window_hours: 24,
      total: 50,
      failed: 4,
      dead_lettered: 1,
    });

    // The window is really applied: created_at >= now-24h on every count.
    const wheres = attempts.createQueryBuilder.mock.results.map(
      (r: any) => r.value.where.mock.calls[0],
    );
    expect(wheres).toHaveLength(3);
    const from = wheres[0][1].from as Date;
    expect(from.getTime()).toBeGreaterThan(Date.now() - 25 * 60 * 60 * 1000);
    expect(from.getTime()).toBeLessThan(Date.now() - 23 * 60 * 60 * 1000);
  });

  it('notifications: HEALTHY when the last 24h have attempts and no failures', async () => {
    setNotificationCounts(50, 0, 0);
    const res = await build().health();
    expect(res.checks.notifications.status).toBe('HEALTHY');
    expect(res.checks.notifications.total).toBe(50);
  });

  it('notifications: UNHEALTHY with the error when the aggregate throws', async () => {
    attempts.createQueryBuilder.mockImplementation(() => {
      const builder: Record<string, jest.Mock> = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getCount: jest
          .fn()
          .mockRejectedValue(new Error('relation does not exist')),
      };
      return builder;
    });

    const res = await build().health();
    expect(res.checks.notifications.status).toBe('UNHEALTHY');
    expect(res.checks.notifications.error).toBe('relation does not exist');
  });

  it('stamps generated_at', async () => {
    const before = Date.now();
    const res = await build().health();
    const after = Date.now();
    const stamp = new Date(res.generated_at).getTime();
    expect(stamp).toBeGreaterThanOrEqual(before);
    expect(stamp).toBeLessThanOrEqual(after);
  });

  it('onModuleDestroy closes its clients without throwing even when they reject', async () => {
    process.env.REDIS_HOST = 'redis.internal';
    const quit = jest.fn().mockRejectedValue(new Error('already closed'));
    const disconnect = jest.fn();
    (Redis as unknown as jest.Mock).mockImplementation(() => ({
      ping: jest.fn().mockResolvedValue('PONG'),
      quit,
      disconnect,
    }));
    const close = jest.fn().mockRejectedValue(new Error('closed'));
    (Queue as unknown as jest.Mock).mockImplementation((name: string) => ({
      name,
      getJobCounts: jest.fn().mockResolvedValue({ failed: 0 }),
      close,
    }));

    const service = build();
    await service.health();
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    expect(quit).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shares one redis client and one set of queue handles across calls', async () => {
    process.env.REDIS_HOST = 'redis.internal';
    (Redis as unknown as jest.Mock).mockImplementation(() => ({
      ping: jest.fn().mockResolvedValue('PONG'),
      quit: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn(),
    }));
    (Queue as unknown as jest.Mock).mockImplementation((name: string) => ({
      name,
      getJobCounts: jest
        .fn()
        .mockResolvedValue({ failed: 0, waiting: 0, delayed: 0, active: 0 }),
      close: jest.fn().mockResolvedValue(undefined),
    }));

    const service = build();
    await service.health();
    await flushPromises();
    await service.health();

    expect(Redis).toHaveBeenCalledTimes(1);
    expect(Queue).toHaveBeenCalledTimes(1); // the one registered queue, created once
  });
});
