import { UnauthorizedException } from '@nestjs/common';
import { JwtAccessStrategy } from './jwt-access.strategy';
import { UserRole } from '../enums/user-role.enum';

describe('JwtAccessStrategy canonical request identity', () => {
  const strategy = Object.create(
    JwtAccessStrategy.prototype,
  ) as JwtAccessStrategy;

  it('maps JWT sub to both canonical actor identifiers', () => {
    expect(strategy.validate({ sub: 'user-1', role: 'PATIENT' })).toEqual({
      sub: 'user-1',
      user_id: 'user-1',
      role: UserRole.PATIENT,
    });
  });

  it('rejects a token with an unsupported role', () => {
    expect(() => strategy.validate({ sub: 'user-1', role: 'unknown' })).toThrow(
      UnauthorizedException,
    );
  });
});
