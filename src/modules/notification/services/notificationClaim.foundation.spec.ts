import { Repository } from 'typeorm';
import { NotificationAttempt } from '../../../entities/notification/notification-attempt.entity';
import { NotificationClaimService } from './notificationClaim.service';

describe('NotificationClaimService (NOT-005)', () => {
  const buildService = () => {
    const affected = { value: 0 };
    // The service chains update().set().where().andWhere().execute(), so every
    // builder method must return the same chain object (the previous flat mock
    // returned undefined from set(), breaking the chain inside the service).
    const chain = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn(async () => ({ affected: affected.value })),
    };
    const createQueryBuilder = jest.fn(() => chain);
    const attemptRepo = {
      createQueryBuilder,
    } as unknown as Repository<NotificationAttempt>;
    return {
      service: new NotificationClaimService(attemptRepo),
      execute: chain.execute,
      affected,
    };
  };

  it('tryClaim returns the new token on first call', async () => {
    const { service, affected } = buildService();
    affected.value = 1;
    const token = await service.tryClaim('a-1');
    expect(token).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('tryClaim returns null when another worker holds the claim', async () => {
    const { service, affected } = buildService();
    affected.value = 0;
    const token = await service.tryClaim('a-1');
    expect(token).toBeNull();
  });

  it('startProcessing returns true only if claim token matches and not expired', async () => {
    const { service, affected } = buildService();
    affected.value = 1;
    expect(await service.startProcessing('a-1', 'token-1')).toBe(true);
    affected.value = 0;
    expect(await service.startProcessing('a-1', 'token-1')).toBe(false);
  });

  it('releaseClaim returns true when token matches', async () => {
    const { service, affected } = buildService();
    affected.value = 1;
    expect(await service.releaseClaim('a-1', 't')).toBe(true);
  });

  it('finalise returns true when token matches', async () => {
    const { service, affected } = buildService();
    affected.value = 1;
    expect(
      await service.finalise('a-1', 't', 'PROVIDER_ACCEPTED', {
        latency_ms: 100,
      }),
    ).toBe(true);
  });

  it('finalise returns false when token does not match', async () => {
    const { service, affected } = buildService();
    affected.value = 0;
    expect(
      await service.finalise('a-1', 'wrong-token', 'FAILED', {
        latency_ms: 50,
        error_message: 'x',
      }),
    ).toBe(false);
  });
});
