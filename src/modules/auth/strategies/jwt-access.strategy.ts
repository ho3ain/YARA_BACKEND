import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { normalizeUserRole } from '../enums/user-role.enum';
import {
  AuthenticatedUser,
  JwtAuthPayload,
} from '../interfaces/authenticated-user.interface';

@Injectable()
export class JwtAccessStrategy extends PassportStrategy(
  Strategy,
  'jwt-access',
) {
  constructor() {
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

  validate(payload: JwtAuthPayload): AuthenticatedUser {
    const role = normalizeUserRole(payload.role);
    if (!payload.sub || !role) {
      throw new UnauthorizedException('Invalid access token identity');
    }

    return {
      sub: payload.sub,
      user_id: payload.sub,
      role,
    };
  }
}
