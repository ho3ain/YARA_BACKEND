import { ForbiddenException } from '@nestjs/common';

import { workspacesForRole } from './workspaces';

/** Stable machine code returned when a mobile-only role tries to use Panel auth. */
export const PANEL_ACCESS_DENIED_CODE = 'AUTH.PANEL_ROLE_NOT_ALLOWED';

/**
 * Panel reachability is derived from the server-owned role → workspace map.
 * Unknown roles and roles without a workspace fail closed.
 */
export function assertPanelAccess(role: unknown): void {
  if (workspacesForRole(role).length === 0) {
    throw new ForbiddenException({
      message: 'This account is not allowed to access the operations panel',
      error_code: PANEL_ACCESS_DENIED_CODE,
    });
  }
}
