import { UserRole } from './enums/user-role.enum';

/**
 * SUPER-ADMIN FOUNDATION — the server-owned role → workspace reachability map.
 *
 * These are the FOUR workspaces that actually exist in the product (admin,
 * support, pharmacy, doctor) — the same vocabulary the operations panel
 * routes on. No workspace is invented here. Reachability is ROLE-level only:
 * every request inside a workspace is still authorized per-request by the
 * real guards (PermissionGuard, RolesGuard, membership-scoped services like
 * PharmacistContextService which fail closed without an ACTIVE membership).
 * A client can never widen this list by asking for a workspace.
 */
export const STAFF_WORKSPACES = [
  'admin',
  'support',
  'pharmacy',
  'doctor',
] as const;

export type StaffWorkspace = (typeof STAFF_WORKSPACES)[number];

const ROLE_WORKSPACES: Record<string, readonly StaffWorkspace[]> = {
  [UserRole.ADMIN]: ['admin'],
  [UserRole.SUPER_ADMIN]: STAFF_WORKSPACES,
  [UserRole.SUPPORT]: ['support'],
  [UserRole.PHARMACIST]: ['pharmacy'],
  [UserRole.DOCTOR]: ['doctor'],
  [UserRole.PATIENT]: [],
  [UserRole.CAREGIVER]: [],
};

/** Workspaces the given role may reach (empty for unknown/mobile-only roles). */
export function workspacesForRole(role: unknown): readonly StaffWorkspace[] {
  if (typeof role !== 'string') return [];
  return ROLE_WORKSPACES[role.trim().toLowerCase()] ?? [];
}
