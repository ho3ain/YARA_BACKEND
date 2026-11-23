import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * OptionalJwtAccessGuard — attaches req.user if a valid Bearer token is provided,
 * but allows unauthenticated/guest requests to proceed without throwing 401.
 */
@Injectable()
export class OptionalJwtAccessGuard extends AuthGuard('jwt-access') {
  handleRequest<TUser = any>(
    _err: unknown,
    user: TUser | false,
    _info: unknown,
    _context: ExecutionContext,
  ): TUser {
    return (user || null) as TUser;
  }
}
