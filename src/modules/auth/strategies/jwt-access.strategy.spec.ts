import { UnauthorizedException } from '@nestjs/common';
import { JwtAccessStrategy } from './jwt-access.strategy';
import { UserRole } from '../enums/user-role.enum';

function strategyWith(user: Record<string, unknown> | null) {
  const instance = Object.create(JwtAccessStrategy.prototype) as JwtAccessStrategy & {
    users: { findOne: jest.Mock };
  };
  instance.users = {
    findOne: jest.fn(async () => user),
  };
  return instance;
}

describe('JwtAccessStrategy canonical request identity', () => {
  it('maps JWT sub to both canonical actor identifiers from the live row', async () => {
    const strategy = strategyWith({
      user_id: 'user-1',
      status: 'active',
      role: 'patient',
      password_changed_at: null,
    });

    await expect(strategy.validate({ sub: 'user-1', role: 'PATIENT' })).resolves.toEqual({
      sub: 'user-1',
      user_id: 'user-1',
      role: UserRole.PATIENT,
    });
  });

  it('uses the live role, not a stale claim', async () => {
    const strategy = strategyWith({
      user_id: 'user-1',
      status: 'active',
      role: 'support',
      password_changed_at: null,
    });

    await expect(strategy.validate({ sub: 'user-1', role: 'admin' })).resolves.toMatchObject({
      role: UserRole.SUPPORT,
    });
  });

  it('rejects a token with an unsupported role before a lookup', async () => {
    const strategy = strategyWith(null);
    await expect(strategy.validate({ sub: 'user-1', role: 'unknown' })).rejects.toThrow(
      UnauthorizedException,
    );
    expect(strategy.users.findOne).not.toHaveBeenCalled();
  });

  it('rejects a suspended account even when the token is still signed', async () => {
    const strategy = strategyWith({
      user_id: 'user-1',
      status: 'suspended',
      role: 'admin',
      password_changed_at: null,
    });
    await expect(strategy.validate({ sub: 'user-1', role: 'admin' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a token issued before the password was changed', async () => {
    const strategy = strategyWith({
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
