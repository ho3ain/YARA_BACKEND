import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

/**
 * ConnectionRolesGuard — minimal role check.
 *
 * In V1, both Patient and Caregiver can create/accept connections.
 * The actual authorization (who can connect to whom) is enforced
 * at the service layer.
 */
@Injectable()
export class ConnectionRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowedRoles = this.reflector.get<string[]>(
      'connectionRoles',
      context.getHandler(),
    );
    if (!allowedRoles || allowedRoles.length === 0) {
      return true;
    }
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user || !user.role) {
      throw new ForbiddenException('Authentication required');
    }
    if (!allowedRoles.includes(user.role)) {
      throw new ForbiddenException(
        `Role ${user.role} is not allowed for this action`,
      );
    }
    return true;
  }
}
