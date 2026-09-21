import { UserRole } from './enums/user-role.enum';
import { STAFF_WORKSPACES, workspacesForRole } from './workspaces';

/**
 * SUPER-ADMIN FOUNDATION — the server-owned role → workspace reachability map
 * consumed by GET /auth/me. Reachability is UX routing metadata ONLY: every
 * request inside a workspace remains authorized per-request by the real
 * guards. These pins keep the mapping deterministic and closed — no invented
 * workspaces, no accidental widening for mobile-only roles.
 */
describe('workspacesForRole — server-derived workspace reachability', () => {
  it('super_admin reaches ALL four real staff workspaces', () => {
    expect(workspacesForRole(UserRole.SUPER_ADMIN)).toEqual([
      'admin',
      'support',
      'pharmacy',
      'doctor',
    ]);
    expect(workspacesForRole(UserRole.SUPER_ADMIN)).toEqual(STAFF_WORKSPACES);
  });

  it('every other role reaches exactly its own workspace', () => {
    expect(workspacesForRole(UserRole.ADMIN)).toEqual(['admin']);
    expect(workspacesForRole(UserRole.SUPPORT)).toEqual(['support']);
    expect(workspacesForRole(UserRole.PHARMACIST)).toEqual(['pharmacy']);
    expect(workspacesForRole(UserRole.DOCTOR)).toEqual(['doctor']);
  });

  it('mobile-only roles get NO panel workspace (fail closed on junk too)', () => {
    expect(workspacesForRole(UserRole.PATIENT)).toEqual([]);
    expect(workspacesForRole(UserRole.CAREGIVER)).toEqual([]);
    expect(workspacesForRole('SUPERADMIN')).toEqual([]);
    expect(workspacesForRole(' Super_Admin ')).toEqual(STAFF_WORKSPACES);
    expect(workspacesForRole(undefined)).toEqual([]);
    expect(workspacesForRole(null)).toEqual([]);
    expect(workspacesForRole(42)).toEqual([]);
  });
});
