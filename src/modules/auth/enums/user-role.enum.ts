export enum UserRole {
  ADMIN = 'admin',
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
