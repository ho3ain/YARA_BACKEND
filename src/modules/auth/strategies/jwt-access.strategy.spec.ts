import { UnauthorizedException } from '@nestjs/common';
import { JwtAccessStrategy } from './jwt-access.strategy';
import { UserRole } from '../enums/user-role.enum';
import type { Repository } from 'typeorm';
import type { User } from '../../../entities/auth/user.entity';

function strategyWith(
  user: Record<string, unknown> | null,
  auditRepo?: { create: jest.Mock; save: jest.Mock },
) {
  const users = { findOne: jest.fn(() => Promise.resolve(user)) };
  const previousSecret = process.env.JWT_ACCESS_SECRET;
  process.env.JWT_ACCESS_SECRET =
    previousSecret || 'jwt-strategy-unit-test-secret';
  try {
    const strategy = new JwtAccessStrategy(
      users as unknown as Repository<User>,
      auditRepo as never,
    );
    return { strategy, users };
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = previousSecret;
  }
}

describe('JwtAccessStrategy canonical request identity', () => {
  it('maps JWT sub to both canonical actor identifiers from the live row', async () => {
    const { strategy } = strategyWith({
      user_id: 'user-1',
      status: 'active',
      role: 'patient',
      password_changed_at: null,
    });

    await expect(
      strategy.validate({ sub: 'user-1', role: 'PATIENT' }),
    ).resolves.toEqual({
      sub: 'user-1',
      user_id: 'user-1',
      role: UserRole.PATIENT,
    });
  });

  it('uses the live role, not a stale claim', async () => {
    const { strategy } = strategyWith({
      user_id: 'user-1',
      status: 'active',
      role: 'support',
      password_changed_at: null,
    });

    await expect(
      strategy.validate({ sub: 'user-1', role: 'admin' }),
    ).resolves.toMatchObject({
      role: UserRole.SUPPORT,
    });
  });

  it('Q5: a suspended account is rejected at the guard AND the denial is audited at the guard boundary', async () => {
    const auditRepo = {
      create: jest.fn((row: Record<string, unknown>) => row),
      save: jest.fn(() => Promise.resolve(undefined)),
    };
    const { strategy } = strategyWith(
      {
        user_id: 'user-9',
        status: 'suspended',
        role: 'doctor',
        password_changed_at: null,
      },
      auditRepo,
    );
    await expect(
      strategy.validate({ sub: 'user-9', role: 'DOCTOR' }),
    ).rejects.toThrow(UnauthorizedException);
    expect(auditRepo.save).toHaveBeenCalledTimes(1);
    const row = auditRepo.create.mock.calls[0][0];
    expect(row.action).toBe('auth.suspended_access_denied');
    expect(row.performed_by).toBe('user-9');
    // no token, no credential, no clinical content in the audit payload
    expect(JSON.stringify(row)).not.toContain('Bearer');
    expect(JSON.stringify(row.payload)).toContain('AUTH.ACCOUNT_SUSPENDED');
  });

  it('Q5: an unknown subject is rejected without a fabricated audit identity', async () => {
    const auditRepo = {
      create: jest.fn((row: Record<string, unknown>) => row),
      save: jest.fn(() => Promise.resolve(undefined)),
    };
    const { strategy } = strategyWith(null, auditRepo);
    await expect(
      strategy.validate({ sub: 'ghost', role: 'DOCTOR' }),
    ).rejects.toThrow(UnauthorizedException);
    expect(auditRepo.save).not.toHaveBeenCalled();
  });

  it('rejects a token with an unsupported role before a lookup', async () => {
    const { strategy, users } = strategyWith(null);
    await expect(
      strategy.validate({ sub: 'user-1', role: 'unknown' }),
    ).rejects.toThrow(UnauthorizedException);
    expect(users.findOne).not.toHaveBeenCalled();
  });

  it('rejects a suspended account even when the token is still signed', async () => {
    const { strategy } = strategyWith({
      user_id: 'user-1',
      status: 'suspended',
      role: 'admin',
      password_changed_at: null,
    });
    await expect(
      strategy.validate({ sub: 'user-1', role: 'admin' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a token issued before the password was changed', async () => {
    const { strategy } = strategyWith({
      user_id: 'user-1',
      status: 'active',
      role: 'admin',
      password_changed_at: new Date('2026-09-23T12:00:00Z'),
    });
    await expect(
      strategy.validate({
        sub: 'user-1',
        role: 'admin',
        iat: Math.floor(new Date('2026-09-23T11:00:00Z').getTime() / 1000),
      }),
    ).rejects.toThrow(UnauthorizedException);
  });
});
