import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { normalizeUserRole } from '../enums/user-role.enum';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const configuredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!configuredRoles?.length) return true;

    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
    }>();
    const userRole = normalizeUserRole(request.user?.role);
    const requiredRoles = configuredRoles
      .map(normalizeUserRole)
      .filter((role) => role !== null);

    if (!userRole) {
      throw new ForbiddenException('Invalid authenticated user role');
    }

    if (!requiredRoles.includes(userRole)) {
      throw new ForbiddenException('You do not have access to this resource');
    }

    return true;
  }
}
