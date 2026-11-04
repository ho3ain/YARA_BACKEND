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
function makeService(
  row: Record<string, unknown> = {},
  user: Record<string, unknown> = {},
) {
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

  const service = new AppLockService(
    settings as never,
    users as never,
    challenges as never,
  );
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
        expect(new Date(String(state.locked_until)).getTime()).toBeGreaterThan(
          Date.now(),
        );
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

    expect(challenges.consumeVerifier).toHaveBeenCalledWith(
      'u1',
      'pin_recovery',
      'verifier-token',
    );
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

    await expect(service.setBiometric('u1', true)).rejects.toBeInstanceOf(
      HttpException,
    );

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

/**
 * REGRESSION — release verification FIX-12 (cold account, no stored row).
 *
 * Every test above mocks a repository whose findOne() returns a FULLY POPULATED
 * row, so the "no row exists yet" path was never exercised — and that path was
 * broken in production:
 *
 *   findOrCreate() returned `this.settings.create({ user_id })`, an in-memory
 *   entity. TypeORM's `default:` values are DATABASE column defaults and are NOT
 *   applied to the object, so consecutive_failures was undefined. reportFailure()
 *   then computed `undefined + 1` = NaN and PostgreSQL rejected the INSERT:
 *       QueryFailedError: invalid input syntax for type integer: "NaN"
 *   Every POST /account/app-lock/failure returned HTTP 500, the row was never
 *   created, so it failed again on the next attempt, and the cooldown could
 *   NEVER engage — silently defeating the server-side brute-force throttle this
 *   table exists to provide.
 *
 * The mock below reproduces BOTH halves of the real behaviour: create() yields
 * only the fields it was given, and save() rejects a non-integer exactly as
 * PostgreSQL does. Without that fidelity the suite stays green while the product
 * is broken, which is precisely how this shipped.
 */
function makeColdService() {
  let stored: Record<string, unknown> | null = null;

  const settings = {
    findOne: jest.fn(async () => stored),
    // TypeORM repository.create(): a plain object carrying ONLY the given
    // fields — database column defaults are not materialised in memory.
    create: jest.fn((fields: Record<string, unknown>) => ({ ...fields })),
    save: jest.fn(async (entity: Record<string, unknown>) => {
      const failures = entity.consecutive_failures;
      if (failures !== undefined && !Number.isInteger(failures)) {
        throw new Error(
          `QueryFailedError: invalid input syntax for type integer: "${String(failures)}"`,
        );
      }
      stored = { security_id: 'sec-1', ...entity };
      return stored;
    }),
  };
  const users = {
    findOne: jest.fn(async () => ({ user_id: 'u1', email: 'a@b.c' })),
  };
  const challenges = {
    issue: jest.fn(async () => ({ channel: 'email', delivered: true })),
    verify: jest.fn(async () => ({ verifier: 'v1' })),
    consumeVerifier: jest.fn(async () => undefined),
    clear: jest.fn(async () => undefined),
  };

  const service = new AppLockService(
    settings as never,
    users as never,
    challenges as never,
  );
  return { service, settings, getStored: () => stored };
}

describe('AppLockService — cold account with no stored security row', () => {
  it('records the FIRST wrong PIN instead of dying on a NaN integer', async () => {
    const { service, getStored } = makeColdService();

    const state = await service.reportFailure('u1');

    expect(state.consecutive_failures).toBe(1);
    expect(state.attempts_left).toBe(4);
    expect(state.locked_until).toBeNull();
    expect(getStored()?.consecutive_failures).toBe(1);
  });

  it('locks a cold account after the free attempts, exactly like a warm one', async () => {
    const { service } = makeColdService();

    let last:
      { locked_until: string | null; attempts_left: number | null } | undefined;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      last = await service.reportFailure('u1');
    }

    expect(last?.attempts_left).toBeNull();
    expect(new Date(String(last?.locked_until)).getTime()).toBeGreaterThan(
      Date.now(),
    );
  });

  it('the cooldown keeps growing for a cold account too', async () => {
    const { service } = makeColdService();

    for (let attempt = 0; attempt < 5; attempt += 1)
      await service.reportFailure('u1');
    const fifth = await service.get('u1');
    const fifthUntil = new Date(String(fifth.locked_until)).getTime();
    await service.reportFailure('u1');
    const sixth = await service.get('u1');
    const sixthUntil = new Date(String(sixth.locked_until)).getTime();

    expect(sixthUntil).toBeGreaterThan(fifthUntil);
  });

  it('materialises the documented default state when the row is created', async () => {
    const { service, getStored } = makeColdService();

    const state = await service.get('u1');

    expect(state).toMatchObject({
      pin_enabled: false,
      pin_scheme: 'local-hash-v1',
      biometric_enabled: false,
      consecutive_failures: 0,
      locked_until: null,
    });
    expect(getStored()).not.toBeNull();
  });

  it('a verified unlock clears a lock that was built from a cold start', async () => {
    const { service } = makeColdService();

    for (let attempt = 0; attempt < 6; attempt += 1)
      await service.reportFailure('u1');
    const cleared = await service.reportSuccess('u1');

    expect(cleared.consecutive_failures).toBe(0);
    expect(cleared.locked_until).toBeNull();
  });
});
