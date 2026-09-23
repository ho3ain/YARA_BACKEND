import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { normalizeUserRole } from '../enums/user-role.enum';
import {
  AuthenticatedUser,
  JwtAuthPayload,
} from '../interfaces/authenticated-user.interface';

/**
 * Live cutoff for access tokens (status, role, password change).
 *
 * A global guard cannot do this: it runs before the route JWT guard, so
 * `req.user` is still unset. The check belongs here, after the signature is
 * verified and before the request is treated as authenticated.
 */
@Injectable()
export class JwtAccessStrategy extends PassportStrategy(
  Strategy,
  'jwt-access',
) {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      throw new Error(
        'JWT_ACCESS_SECRET is not defined in environment variables',
      );
    }

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: secret,
    });
  }

  async validate(payload: JwtAuthPayload): Promise<AuthenticatedUser> {
    const claimed = normalizeUserRole(payload.role);
    if (!payload.sub || !claimed) {
      throw new UnauthorizedException('Invalid access token identity');
    }
    if (!this.users?.findOne) {
      throw new UnauthorizedException('Invalid access token identity');
    }

    const user = await this.users.findOne({
      where: { user_id: payload.sub },
      select: ['user_id', 'status', 'role', 'password_changed_at'],
    });
    if (!user || user.status !== 'active') {
      throw new UnauthorizedException({
        message: 'Account is suspended',
        error_code: 'AUTH.ACCOUNT_SUSPENDED',
      });
    }

    const role = normalizeUserRole(user.role);
    if (!role) {
      throw new UnauthorizedException('Invalid user role');
    }

    if (user.password_changed_at) {
      const changed = new Date(user.password_changed_at).getTime();
      const issued = typeof payload.iat === 'number' ? payload.iat * 1000 : 0;
      if (issued + 1000 < changed) {
        throw new UnauthorizedException({
          message: 'Session is no longer valid',
          error_code: 'AUTH.SESSION_REVOKED',
        });
      }
    }

    return {
      sub: payload.sub,
      user_id: payload.sub,
      role,
    };
  }
}
