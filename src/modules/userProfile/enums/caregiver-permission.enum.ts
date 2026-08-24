export enum CaregiverPermission {
  VIEW_PROFILE = 'view_profile',
  EDIT_PROFILE = 'edit_profile',

  VIEW_MEDICATIONS = 'view_medications',
  EDIT_MEDICATIONS = 'edit_medications',

  VIEW_MEASUREMENTS = 'view_measurements',
  EDIT_MEASUREMENTS = 'edit_measurements',

  VIEW_ACTIVITIES = 'view_activities',
  EDIT_ACTIVITIES = 'edit_activities',

  VIEW_SYMPTOMS = 'view_symptoms',
  EDIT_SYMPTOMS = 'edit_symptoms',

  VIEW_ROUTINES = 'view_routines',
  EDIT_ROUTINES = 'edit_routines',

  MANAGE_REMINDERS = 'manage_reminders',
  MANAGE_CAREGIVERS = 'manage_caregivers',
}

/** Normalize legacy casing without accepting unknown permission names. */
export function normalizeCaregiverPermission(
  value: unknown,
): CaregiverPermission | null {
  if (typeof value !== 'string') return null;

  const normalized = value.trim().toLowerCase();
  return Object.values(CaregiverPermission).includes(
    normalized as CaregiverPermission,
  )
    ? (normalized as CaregiverPermission)
    : null;
}

export function normalizeCaregiverPermissionInput(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const permissions: unknown[] = value;
  return permissions.map((permission) => {
    return normalizeCaregiverPermission(permission) ?? permission;
  });
}
