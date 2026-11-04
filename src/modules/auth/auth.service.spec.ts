import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import * as bcrypt from 'bcrypt';

import { AuthService } from './auth.service';
import { User } from '../../entities/auth/user.entity';

/**
 * OPS-010 — the login-side half of staff provisioning: a suspended account
 * must not be able to start (or restart) a session, and the refusal must not
 * leak the suspension to a caller that cannot present the right password.
 */
describe('AuthService.validateUser — suspended accounts (OPS-010)', () => {
  const password = 'Sup3r-Secret!';
  const salt = '0123456789abcdef0123456789abcdef';
  let passwordHash: string;
  let users: { findOne: jest.Mock };

  const makeUser = (overrides: Record<string, unknown> = {}): User =>
    ({
      user_id: 'u-1',
      email: 'agent@yara.example',
      phone_number: '+989120000001',
      password_hash: passwordHash,
      salt,
      role: 'support',
      status: 'active',
      ...overrides,
    }) as unknown as User;

  const makeService = () =>
    new AuthService(
      users as unknown as never,
      {} as unknown as never,
      {} as unknown as never,
      {} as JwtService,
    );

  beforeAll(async () => {
    // Canonical digest — exactly what AuthService.register* writes.
    passwordHash = await bcrypt.hash(password + salt, 12);
  });

  beforeEach(() => {
    users = { findOne: jest.fn() };
  });

  it('accepts an active account with valid credentials', async () => {
    const user = makeUser();
    users.findOne.mockResolvedValue(user);

    await expect(
      makeService().validateUser('agent@yara.example', password),
    ).resolves.toBe(user);
  });

  it('refuses a suspended account with 401 after the password verifies', async () => {
    users.findOne.mockResolvedValue(makeUser({ status: 'suspended' }));

    await expect(
      makeService().validateUser('agent@yara.example', password),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('does not reveal suspension to a caller with the wrong password', async () => {
    users.findOne.mockResolvedValue(makeUser({ status: 'suspended' }));

    await expect(
      makeService().validateUser('agent@yara.example', 'wrong-Passw0rd!'),
    ).rejects.toThrow('Invalid email or password');
  });

  it('refuses an unknown account with the same generic message', async () => {
    users.findOne.mockResolvedValue(null);

    await expect(
      makeService().validateUser('nobody@yara.example', password),
    ).rejects.toThrow('Invalid email or password');
  });
});

/**
 * Login/register panel work — the domain refusals carry STABLE machine codes
 * next to their unchanged human messages. AllExceptionsFilter promotes
 * `error_code` to the envelope `code`, so clients switch on codes and never
 * parse message text. Messages and HTTP statuses are asserted here too, so a
 * future edit cannot silently change the wire contract.
 */
describe('AuthService — stable auth error codes (panel login/register)', () => {
  const password = 'Sup3r-Secret!';
  const salt = '0123456789abcdef0123456789abcdef';
  let passwordHash: string;
  let users: { findOne: jest.Mock };

  const makeUser = (overrides: Record<string, unknown> = {}): User =>
    ({
      user_id: 'u-1',
      email: 'agent@yara.example',
      phone_number: '+989120000001',
      password_hash: passwordHash,
      salt,
      role: 'pharmacist',
      status: 'active',
      ...overrides,
    }) as unknown as User;

  const makeService = () =>
    new AuthService(
      users as unknown as never,
      {} as unknown as never,
      {} as unknown as never,
      {} as JwtService,
    );

  beforeAll(async () => {
    passwordHash = await bcrypt.hash(password + salt, 12);
  });

  beforeEach(() => {
    users = { findOne: jest.fn() };
  });

  it('unknown account and wrong password both carry AUTH.INVALID_CREDENTIALS and the same message', async () => {
    users.findOne.mockResolvedValue(null);
    const unknown = await makeService()
      .validateUser('nobody@yara.example', password)
      .catch((e) => e);
    expect(unknown).toBeInstanceOf(UnauthorizedException);
    expect(unknown.getResponse()).toEqual({
      message: 'Invalid email or password',
      error_code: 'AUTH.INVALID_CREDENTIALS',
    });

    users.findOne.mockResolvedValue(makeUser());
    const wrong = await makeService()
      .validateUser('agent@yara.example', 'Wrong-Passw0rd!')
      .catch((e) => e);
    expect(wrong).toBeInstanceOf(UnauthorizedException);
    expect(wrong.getResponse()).toEqual({
      message: 'Invalid email or password',
      error_code: 'AUTH.INVALID_CREDENTIALS',
    });
  });

  it('suspension carries AUTH.ACCOUNT_SUSPENDED (still 401, still after password check)', async () => {
    users.findOne.mockResolvedValue(makeUser({ status: 'suspended' }));

    const refused = await makeService()
      .validateUser('agent@yara.example', password)
      .catch((e) => e);

    expect(refused).toBeInstanceOf(UnauthorizedException);
    expect(refused.getStatus()).toBe(401);
    expect(refused.getResponse()).toEqual({
      message: 'Account is suspended',
      error_code: 'AUTH.ACCOUNT_SUSPENDED',
    });
  });

  it('duplicate registration carries AUTH.DUPLICATE_ACCOUNT without revealing which field matched', async () => {
    users.findOne.mockResolvedValue(makeUser());

    const refused = await makeService()
      .registerPharmacist({
        email: 'agent@yara.example',
        phone_number: '+989120000001',
        password,
      })
      .catch((e) => e);

    expect(refused).toBeInstanceOf(UnauthorizedException);
    expect(refused.getStatus()).toBe(401);
    expect(refused.getResponse()).toEqual({
      message: 'Email or phone number already in use',
      error_code: 'AUTH.DUPLICATE_ACCOUNT',
    });
  });
});

/**
 * B-FIX — logout is an IDEMPOTENT revocation: the goal state ("this refresh
 * token must no longer grant access") already holds for a missing, stale or
 * already-revoked token. The old contract (required token + 401 on unknown)
 * made every empty-body logout a 400 and every double logout a 401.
 */
describe('AuthService.login — app session contract', () => {
  const originalAccessSecret = process.env.JWT_ACCESS_SECRET;
  const originalRefreshSecret = process.env.JWT_REFRESH_SECRET;

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
  });

  afterAll(() => {
    process.env.JWT_ACCESS_SECRET = originalAccessSecret;
    process.env.JWT_REFRESH_SECRET = originalRefreshSecret;
  });

  it('returns the authenticated user the app needs to hydrate account state', async () => {
    const users = {
      save: jest.fn().mockResolvedValue(undefined),
    };
    const sessions = {
      create: jest.fn((value: unknown) => value),
      save: jest.fn().mockResolvedValue(undefined),
    };
    const jwt = {
      sign: jest.fn(
        (_payload: unknown, options: { secret: string }) =>
          `signed-with-${options.secret}`,
      ),
    };
    const service = new AuthService(
      users as unknown as never,
      sessions as unknown as never,
      {} as unknown as never,
      jwt as unknown as JwtService,
    );
    const user = {
      user_id: 'u-42',
      email: 'patient@yara.example',
      role: 'PATIENT',
      onboarding_completed: true,
      preferred_language: 'fa',
      must_change_password: false,
    } as unknown as User;

    await expect(service.login(user, '127.0.0.1', 'jest')).resolves.toEqual({
      access_token: 'signed-with-test-access-secret',
      refresh_token: 'signed-with-test-refresh-secret',
      onboarding_completed: true,
      preferred_language: 'fa',
      must_change_password: false,
      user: {
        user_id: 'u-42',
        email: 'patient@yara.example',
        role: 'patient',
        onboarding_completed: true,
        preferred_language: 'fa',
        must_change_password: false,
      },
    });
  });
});

describe('AuthService.logout — idempotent revocation (B-FIX)', () => {
  let sessions: { delete: jest.Mock };

  const makeLogoutService = () =>
    new AuthService(
      {} as unknown as never,
      sessions as unknown as never,
      {} as unknown as never,
      {} as JwtService,
    );

  beforeEach(() => {
    sessions = { delete: jest.fn() };
  });

  it('revokes a live token → «Logged out successfully»', async () => {
    sessions.delete.mockResolvedValue({ affected: 1 });
    await expect(makeLogoutService().logout('tok-1')).resolves.toEqual({
      message: 'Logged out successfully',
    });
    expect(sessions.delete).toHaveBeenCalledWith({
      refresh_token_hash: createHash('sha256').update('tok-1').digest('hex'),
    });
  });

  it('an unknown / already-revoked token resolves 200 «Already logged out» — never a 401', async () => {
    sessions.delete.mockResolvedValue({ affected: 0 });
    await expect(makeLogoutService().logout('stale-token')).resolves.toEqual({
      message: 'Already logged out',
    });
  });

  it('a MISSING token (old empty-body client) resolves 200 «Already logged out» — never a 400', async () => {
    await expect(makeLogoutService().logout(undefined)).resolves.toEqual({
      message: 'Already logged out',
    });
    expect(sessions.delete).not.toHaveBeenCalled();
  });
});
