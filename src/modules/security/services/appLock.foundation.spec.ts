import { HttpException } from '@nestjs/common';

import { AppLockService } from './appLock.service';

/**
 * The app-lock policy — the part that has to survive the phone.
 *
 * A PIN can be brute-forced offline in at most 10 000 tries, so the only real
 * defence is that failures and cooldowns are remembered *outside* the app's own
 * storage (here, on the account) and that recovery can only ever destroy the PIN,
 * never read it. These three tests are exactly those promises.
 */
function makeService(row: Record<string, unknown> = {}, user: Record<string, unknown> = {}) {
  const stored: Record<string, unknown> = {
    user_id: 'u1',
    pin_enabled: false,
    pin_scheme: 'local-hash-v1',
    biometric_enabled: false,
    pin_set_at: null,
    consecutive_failures: 0,
    locked_until: null,
    ...row,
  };

  const settings = {
    findOne: jest.fn(async () => stored),
    save: jest.fn(async (entity: Record<string, unknown>) => {
      Object.assign(stored, entity);
      return entity;
    }),
  };
  const users = { findOne: jest.fn(async () => ({ user_id: 'u1', ...user })) };
  const challenges = {
    issue: jest.fn(async () => ({ channel: 'email', delivered: true })),
    verify: jest.fn(async () => ({ verifier: 'v1' })),
    consumeVerifier: jest.fn(async () => undefined),
    clear: jest.fn(async () => undefined),
  };

  const service = new AppLockService(settings as never, users as never, challenges as never);
  return { service, stored, settings, challenges };
}

describe('AppLockService', () => {
  it('starts backing off after five free attempts, and grows to a quarter of an hour', async () => {
    const { service, stored } = makeService({ pin_enabled: true });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const state = await service.reportFailure('u1');
      if (attempt < 5) {
        expect(state.locked_until).toBeNull();
        expect(state.attempts_left).toBe(5 - attempt);
      } else {
        expect(new Date(String(state.locked_until)).getTime()).toBeGreaterThan(Date.now());
      }
    }

    expect(stored.consecutive_failures).toBe(5);

    const before = Date.now();
    const later = await service.reportFailure('u1');
    const waitMs = new Date(String(later.locked_until)).getTime() - before;
    // Second lockout must be strictly longer than the first (30 s → 60 s).
    expect(waitMs).toBeGreaterThan(30_000);
    expect(waitMs).toBeLessThanOrEqual(15 * 60_000 + 60_000);
  });

  it('clears the counter on a successful unlock', async () => {
    const { service, stored } = makeService({
      pin_enabled: true,
      consecutive_failures: 4,
      locked_until: new Date(Date.now() + 60_000),
    });

    await service.reportSuccess('u1');
    expect(stored.consecutive_failures).toBe(0);
    expect(stored.locked_until).toBeNull();
  });

  it('recovery destroys the PIN and requires re-enrolment; it never reveals it', async () => {
    const { service, stored, challenges } = makeService({
      pin_enabled: true,
      pin_set_at: new Date('2026-09-01'),
      consecutive_failures: 9,
      biometric_enabled: true,
    });

    const result = await service.finishRecovery('u1', 'verifier-token');

    expect(challenges.consumeVerifier).toHaveBeenCalledWith('u1', 'pin_recovery', 'verifier-token');
    expect(result).toEqual({ reset: true, must_set_new_pin: true });
    expect(stored.pin_enabled).toBe(true); // still protected — recovery is not removal
    expect(stored.pin_set_at).toBeNull();
    expect(stored.biometric_enabled).toBe(false);
    expect(stored.consecutive_failures).toBe(0);
    // Nothing resembling a secret is ever returned.
    expect(JSON.stringify(result)).not.toMatch(/pin_hash|secret/);
  });

  it('refuses biometric without a PIN, and refuses recovery when no PIN exists', async () => {
    const { service, challenges } = makeService({ pin_enabled: false });

    await expect(service.setBiometric('u1', true)).rejects.toBeInstanceOf(HttpException);

    await expect(service.startRecovery('u1')).rejects.toMatchObject({
      response: { code: 'NO_PIN_SET' },
    });
    expect(challenges.issue).not.toHaveBeenCalled();
  });

  it('reports whether recovery is possible at all, from the account itself', async () => {
    const withEmail = makeService({ pin_enabled: true }, { email: 'a@b.c' });
    await expect(withEmail.service.get('u1')).resolves.toMatchObject({
      recovery_available: true,
    });

    const noEmail = makeService({ pin_enabled: true }, { email: null });
    await expect(noEmail.service.get('u1')).resolves.toMatchObject({
      recovery_available: false,
    });
  });
});
