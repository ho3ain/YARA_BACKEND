import { SetMetadata } from '@nestjs/common';

/**
 * OPS-011 — declares the permissions a route requires, e.g.
 * `@Permissions('users.manage')`. All listed codes must currently be granted
 * (fail closed); the PermissionGuard resolves the grant per request.
 */
export const PERMISSIONS_KEY = 'permissions';

export const Permissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
