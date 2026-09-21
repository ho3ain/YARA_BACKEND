export enum UserRole {
  ADMIN = 'admin',
  /**
   * SUPER-ADMIN FOUNDATION — a REAL role inside the same authorization
   * pipeline (role → role_permissions → PermissionGuard/RolesGuard), never a
   * guard bypass. Granted the full administrative permission set by migration
   * 1797000000000; provisioned only through the audited seed bootstrap (it is
   * deliberately NOT in STAFF_ASSIGNABLE_ROLES, so no UI can mint one).
   */
  SUPER_ADMIN = 'super_admin',
  CAREGIVER = 'caregiver',
  DOCTOR = 'doctor',
  PATIENT = 'patient',
  PHARMACIST = 'pharmacist',
  SUPPORT = 'support',
}

/** Accept legacy casing at system boundaries and return one runtime contract. */
export function normalizeUserRole(value: unknown): UserRole | null {
  if (typeof value !== 'string') return null;

  const normalized = value.trim().toLowerCase();
  return Object.values(UserRole).includes(normalized as UserRole)
    ? (normalized as UserRole)
    : null;
}
