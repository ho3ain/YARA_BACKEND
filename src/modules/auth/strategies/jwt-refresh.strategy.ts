import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, ExtractJwt } from 'passport-jwt';
import { normalizeUserRole } from '../enums/user-role.enum';
import {
  AuthenticatedUser,
  JwtAuthPayload,
} from '../interfaces/authenticated-user.interface';

@Injectable()
export class JwtRefreshStrategy extends PassportStrategy(
  Strategy,
  'jwt-refresh',
) {
  constructor() {
    const secret = process.env.JWT_REFRESH_SECRET;

    if (!secret) {
      throw new Error(
        'JWT_REFRESH_SECRET is not defined in environment variables',
      );
    }

    super({
      jwtFromRequest: ExtractJwt.fromBodyField('refresh_token'),
      secretOrKey: secret,
    });
  }

  validate(payload: JwtAuthPayload): AuthenticatedUser {
    const role = normalizeUserRole(payload.role);
    if (!payload.sub || !role) {
      throw new UnauthorizedException('Invalid refresh token identity');
    }

    return {
      sub: payload.sub,
      user_id: payload.sub,
      role,
    };
  }
}
