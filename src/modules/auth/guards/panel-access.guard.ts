import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { assertPanelAccess } from '../panel-access';

/** Server-side Panel session gate; compose after JwtAccessGuard. */
@Injectable()
export class PanelAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
    }>();

    if (!request.user?.user_id) {
      throw new UnauthorizedException('Authentication required');
    }

    // The JWT strategy populates this role from the current database user.
    assertPanelAccess(request.user.role);
    return true;
  }
}
