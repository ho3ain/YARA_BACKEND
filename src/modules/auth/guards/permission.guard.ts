import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { PermissionsService } from '../services/permissions.service';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { normalizeUserRole } from '../enums/user-role.enum';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';

/**
 * The stable machine-readable reason carried in the 403 envelope
 * (`code` in the error contract) whenever a required permission is missing.
 */
export const PERMISSION_DENIED_CODE = 'PERMISSION_DENIED';

/**
 * OPS-011 — the one shared permission gate.
 *
 * Resolution happens per request: the guard asks `PermissionsService` what the
 * actor may do RIGHT NOW, so grants, revocations and suspensions apply to the
 * next request without any logout. Fail-closed on every path:
 *
 *   - no authenticated user        → 401
 *   - no grant for the permission  → 403 `PERMISSION_DENIED`
 *   - inactive/unknown account     → resolves to no permissions → 403
 *
 * A route without `@Permissions` passes this guard untouched — gate *presence*
 * for every operational namespace is enforced by the route-coverage arch test
 * (OPS-016), not by silently denying the whole app here. The guard also
 * honours the legacy `connectionRoles` handler metadata (absorbing
 * ConnectionRolesGuard, OPS-011 merge) with identical semantics.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
      [key: string]: unknown;
    }>();

    const required = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (required?.length) {
      const user = request.user;
      if (!user?.user_id) {
        throw new UnauthorizedException('Authentication required');
      }

      const granted = await this.permissions.loadForUser(user.user_id);
      const missing = required.filter((code) => !granted.includes(code));

      if (missing.length > 0) {
        throw new ForbiddenException({
          error_code: PERMISSION_DENIED_CODE,
          message: 'You do not have permission to perform this action',
          details: { missing },
        });
      }

      // Current-state permissions ride the request identity for downstream
      // consumers and audit — never into the token itself.
      user.permissions = granted;
    }

    // Legacy connection-role check, absorbed from ConnectionRolesGuard.
    const allowedRoles = this.reflector.get<string[]>(
      'connectionRoles',
      context.getHandler(),
    );
    if (allowedRoles?.length) {
      const user = request.user;
      const userRole = normalizeUserRole(user?.role);
      if (!user || !userRole) {
        throw new ForbiddenException('Authentication required');
      }
      if (!allowedRoles.map(normalizeUserRole).includes(userRole)) {
        throw new ForbiddenException(
          `Role ${userRole} is not allowed for this action`,
        );
      }
    }

    return true;
  }
}
