import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { DevicePrincipalService } from '../services/devicePrincipal.service';
import type { AccountActor } from '../actor.decorator';

/**
 * Accepts either a real login or an installation secret, never neither.
 *
 * Delegation matters: the JWT branch goes through the project's own
 * `JwtAccessGuard`, so signature verification, expiry and `request.user` stay in
 * one implementation for the whole app. The install branch only proves control
 * of *this* installation — enough to read and spend its own export allowance,
 * and nothing else: it carries no user id, so an install token can never be
 * used to reach another device's rows.
 */
@Injectable()
export class InstallOrJwtGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtAccessGuard,
    private readonly principals: DevicePrincipalService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<{
        headers: Record<string, string | undefined>;
        user?: unknown;
        accountActor?: AccountActor;
        ip?: string;
      }>();

    if (request.headers['authorization']) {
      const ok = await this.jwt.canActivate(context as never);
      if (!ok) throw new UnauthorizedException({ code: 'TOKEN_INVALID' });
      return true;
    }

    const principal = await this.principals.resolve(
      request.headers['x-install-secret'],
      request.headers['x-install-principal'],
    );
    if (!principal) {
      throw new UnauthorizedException({ code: 'AUTH_OR_INSTALL_REQUIRED' });
    }

    request.accountActor = { kind: 'device', principal_id: principal.principal_id };
    return true;
  }
}
