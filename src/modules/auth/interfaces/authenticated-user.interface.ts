import { UserRole } from '../enums/user-role.enum';

/** JWT claims issued by Salamat. `sub` is always the authenticated User ID. */
export interface JwtAuthPayload {
  sub: string;
  role: string;
  iat?: number;
  exp?: number;
}

/**
 * Canonical request identity populated by the JWT strategies.
 *
 * `sub` and `user_id` identify the actor User. A Patient/Health Subject is
 * resolved separately and must never be inferred from these fields.
 *
 * `permissions` is NOT a token claim (mutable authorization state never rides
 * the token): the PermissionGuard attaches the current, DB-resolved grant set
 * per request (OPS-011). Absent whenever no permission gate ran.
 */
export interface AuthenticatedUser {
  sub: string;
  user_id: string;
  role: UserRole;
  permissions?: string[];
}
