import {
  IdempotencyRetentionService,
  resolveIdempotencyRetentionDays,
} from './idempotency-retention.service';

describe('IdempotencyRetentionService (Q14: 90-day default)', () => {
  it('defaults to 90 days and refuses unsafe windows', () => {
    expect(resolveIdempotencyRetentionDays(undefined)).toBe(90);
    expect(resolveIdempotencyRetentionDays('')).toBe(90);
    expect(resolveIdempotencyRetentionDays('30')).toBe(30);
    expect(resolveIdempotencyRetentionDays('0')).toBe(90);
    expect(resolveIdempotencyRetentionDays('-5')).toBe(90);
    expect(resolveIdempotencyRetentionDays('abc')).toBe(90);
  });

  it('purges only keys older than the window, computed from the injected clock', async () => {
    const deleted: Array<{ created_at: { _value: Date } }> = [];
    const repo = {
      delete: jest.fn((where: { created_at: { _value: Date } }) => {
        deleted.push(where);
        return Promise.resolve({ affected: 3 });
      }),
    };
    const service = new IdempotencyRetentionService(repo as never);
    const now = new Date('2026-11-04T00:00:00.000Z');
    await expect(service.purgeExpired(now)).resolves.toBe(3);
    expect(repo.delete).toHaveBeenCalledTimes(1);
    // The cutoff is encoded as a TypeORM LessThan() find operator; verify its
    // value is exactly now - 90 days without depending on its internals.
    const operator = deleted[0].created_at;
    expect(operator._value.toISOString()).toBe('2026-08-06T00:00:00.000Z');
  });

  it('a failing purge is contained by the scheduler wrapper (logged, not thrown)', async () => {
    const repo = {
      delete: jest.fn(() => Promise.reject(new Error('db down'))),
    };
    const service = new IdempotencyRetentionService(repo as never);
    await expect(service.scheduledPurge()).resolves.toBeUndefined();
  });
});
