export enum CaregiverPermission {
  // Profile
  VIEW_PROFILE = 'view_profile',
  EDIT_PROFILE = 'edit_profile',

  // V1 compatibility. These are explicit historical grants, not defaults.
  EDIT_MEDICATIONS = 'edit_medications',
  EDIT_MEASUREMENTS = 'edit_measurements',
  EDIT_ACTIVITIES = 'edit_activities',
  EDIT_SYMPTOMS = 'edit_symptoms',
  EDIT_ROUTINES = 'edit_routines',

  // Medication — separate View / Log / Manage tiers
  VIEW_MEDICATIONS = 'view_medications',
  LOG_MEDICATIONS = 'log_medications',
  MANAGE_MEDICATION_PLAN = 'manage_medication_plan',

  // Measurement — separate View / Log / Manage tiers
  VIEW_MEASUREMENTS = 'view_measurements',
  LOG_MEASUREMENTS = 'log_measurements',
  MANAGE_MEASUREMENT_PLAN = 'manage_measurement_plan',

  // Activity — separate View / Log / Manage tiers
  VIEW_ACTIVITIES = 'view_activities',
  LOG_ACTIVITIES = 'log_activities',
  MANAGE_ACTIVITY_PLAN = 'manage_activity_plan',

  // Mood — separate from Symptoms (default OFF)
  VIEW_MOOD = 'view_mood',
  LOG_MOOD = 'log_mood',

  // Symptoms — separate from Mood (default OFF)
  VIEW_SYMPTOMS = 'view_symptoms',
  LOG_SYMPTOMS = 'log_symptoms',

  // Routines
  VIEW_ROUTINES = 'view_routines',
  MANAGE_ROUTINES = 'manage_routines',

  // Care Tasks
  MANAGE_CARE_TASKS = 'manage_care_tasks',

  // Appointment booking is a separate, explicit grant. Other care/profile
  // permissions must never silently authorize booking on a patient's behalf.
  BOOK_APPOINTMENTS = 'book_appointments',

  // Reports & Adherence (default OFF)
  VIEW_REPORTS = 'view_reports',
  VIEW_ADHERENCE = 'view_adherence',

  // Notifications (default OFF)
  RECEIVE_REMINDERS = 'receive_reminders',
  RECEIVE_FOLLOWUPS = 'receive_followups',
  RECEIVE_ALERTS = 'receive_alerts',

  // Caregiver management (owner only, with policy)
  MANAGE_REMINDERS = 'manage_reminders',
  MANAGE_CAREGIVERS = 'manage_caregivers',
}

/** Permission tiers for validation and documentation. */
export const PERMISSION_TIERS: Record<
  CaregiverPermission,
  'view' | 'log' | 'manage' | 'receive' | 'profile' | 'other'
> = {
  view_profile: 'profile',
  edit_profile: 'profile',
  edit_medications: 'manage',
  edit_measurements: 'manage',
  edit_activities: 'manage',
  edit_symptoms: 'manage',
  edit_routines: 'manage',

  view_medications: 'view',
  log_medications: 'log',
  manage_medication_plan: 'manage',

  view_measurements: 'view',
  log_measurements: 'log',
  manage_measurement_plan: 'manage',

  view_activities: 'view',
  log_activities: 'log',
  manage_activity_plan: 'manage',

  view_mood: 'view',
  log_mood: 'log',

  view_symptoms: 'view',
  log_symptoms: 'log',

  view_routines: 'view',
  manage_routines: 'manage',

  manage_care_tasks: 'manage',
  book_appointments: 'manage',

  view_reports: 'view',
  view_adherence: 'view',

  receive_reminders: 'receive',
  receive_followups: 'receive',
  receive_alerts: 'receive',

  manage_reminders: 'manage',
  manage_caregivers: 'manage',
};

/**
 * Permissions that default to OFF for new caregiver relationships.
 * The patient must explicitly grant these.
 */
export const DEFAULT_OFF_PERMISSIONS: CaregiverPermission[] = [
  CaregiverPermission.VIEW_MOOD,
  CaregiverPermission.LOG_MOOD,
  CaregiverPermission.VIEW_SYMPTOMS,
  CaregiverPermission.LOG_SYMPTOMS,
  CaregiverPermission.EDIT_SYMPTOMS,
  CaregiverPermission.VIEW_REPORTS,
  CaregiverPermission.VIEW_ADHERENCE,
  CaregiverPermission.RECEIVE_REMINDERS,
  CaregiverPermission.RECEIVE_FOLLOWUPS,
  CaregiverPermission.RECEIVE_ALERTS,
  CaregiverPermission.BOOK_APPOINTMENTS,
];

/**
 * Permissions that imply viewing (a higher tier grants the lower tier's read).
 * Used for authorization fallback when a caller requests VIEW but the
 * relationship only grants MANAGE (which is a superset).
 */
export const PERMISSION_IMPLIES_VIEW: Partial<
  Record<CaregiverPermission, CaregiverPermission[]>
> = {
  [CaregiverPermission.LOG_MEDICATIONS]: [CaregiverPermission.VIEW_MEDICATIONS],
  [CaregiverPermission.MANAGE_MEDICATION_PLAN]: [
    CaregiverPermission.VIEW_MEDICATIONS,
    CaregiverPermission.LOG_MEDICATIONS,
    CaregiverPermission.EDIT_MEDICATIONS,
  ],
  [CaregiverPermission.LOG_MEASUREMENTS]: [
    CaregiverPermission.VIEW_MEASUREMENTS,
  ],
  [CaregiverPermission.MANAGE_MEASUREMENT_PLAN]: [
    CaregiverPermission.VIEW_MEASUREMENTS,
    CaregiverPermission.LOG_MEASUREMENTS,
    CaregiverPermission.EDIT_MEASUREMENTS,
  ],
  [CaregiverPermission.LOG_ACTIVITIES]: [CaregiverPermission.VIEW_ACTIVITIES],
  [CaregiverPermission.MANAGE_ACTIVITY_PLAN]: [
    CaregiverPermission.VIEW_ACTIVITIES,
    CaregiverPermission.LOG_ACTIVITIES,
    CaregiverPermission.EDIT_ACTIVITIES,
  ],
  [CaregiverPermission.LOG_MOOD]: [CaregiverPermission.VIEW_MOOD],
  [CaregiverPermission.LOG_SYMPTOMS]: [CaregiverPermission.VIEW_SYMPTOMS],
  [CaregiverPermission.MANAGE_ROUTINES]: [
    CaregiverPermission.VIEW_ROUTINES,
    CaregiverPermission.EDIT_ROUTINES,
  ],
  // Explicit V1 EDIT grants covered the existing management and log routes.
  // They do not confer reports, notifications, profile, or another domain.
  [CaregiverPermission.EDIT_MEDICATIONS]: [
    CaregiverPermission.MANAGE_MEDICATION_PLAN,
    CaregiverPermission.LOG_MEDICATIONS,
    CaregiverPermission.VIEW_MEDICATIONS,
  ],
  [CaregiverPermission.EDIT_MEASUREMENTS]: [
    CaregiverPermission.MANAGE_MEASUREMENT_PLAN,
    CaregiverPermission.LOG_MEASUREMENTS,
    CaregiverPermission.VIEW_MEASUREMENTS,
  ],
  [CaregiverPermission.EDIT_ACTIVITIES]: [
    CaregiverPermission.MANAGE_ACTIVITY_PLAN,
    CaregiverPermission.LOG_ACTIVITIES,
    CaregiverPermission.VIEW_ACTIVITIES,
  ],
  [CaregiverPermission.EDIT_SYMPTOMS]: [
    CaregiverPermission.LOG_SYMPTOMS,
    CaregiverPermission.VIEW_SYMPTOMS,
  ],
  [CaregiverPermission.EDIT_ROUTINES]: [
    CaregiverPermission.MANAGE_ROUTINES,
    CaregiverPermission.VIEW_ROUTINES,
  ],
};

/**
 * Legacy permission mapping for backward compatibility.
 * Maps old-style VIEW and EDIT permissions to the new granular model.
 * Conservative: EDIT_* maps to the closest LOG/MANAGE equivalent without
 * granting more than before.
 */
export const LEGACY_PERMISSION_MAP: Record<string, CaregiverPermission[]> = {
  view_profile: [CaregiverPermission.VIEW_PROFILE],
  edit_profile: [CaregiverPermission.EDIT_PROFILE],

  view_medications: [CaregiverPermission.VIEW_MEDICATIONS],
  edit_medications: [
    CaregiverPermission.MANAGE_MEDICATION_PLAN,
    CaregiverPermission.LOG_MEDICATIONS,
    CaregiverPermission.VIEW_MEDICATIONS,
  ],

  view_measurements: [CaregiverPermission.VIEW_MEASUREMENTS],
  edit_measurements: [
    CaregiverPermission.MANAGE_MEASUREMENT_PLAN,
    CaregiverPermission.LOG_MEASUREMENTS,
    CaregiverPermission.VIEW_MEASUREMENTS,
  ],

  view_activities: [CaregiverPermission.VIEW_ACTIVITIES],
  edit_activities: [
    CaregiverPermission.MANAGE_ACTIVITY_PLAN,
    CaregiverPermission.LOG_ACTIVITIES,
    CaregiverPermission.VIEW_ACTIVITIES,
  ],

  view_symptoms: [], // default OFF — must be explicitly granted
  edit_symptoms: [], // default OFF — must be explicitly granted

  view_routines: [CaregiverPermission.VIEW_ROUTINES],
  edit_routines: [CaregiverPermission.MANAGE_ROUTINES],

  manage_reminders: [CaregiverPermission.MANAGE_REMINDERS],
  manage_caregivers: [CaregiverPermission.MANAGE_CAREGIVERS],
};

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

/**
 * Expand legacy permissions into the new granular model.
 * Conservative: does NOT grant default-off permissions unless explicitly
 * present in the legacy set.
 */
export function expandLegacyPermissions(
  legacyPermissions: readonly string[],
): CaregiverPermission[] {
  const expanded = new Set<CaregiverPermission>();

  for (const legacy of legacyPermissions) {
    const mapped = LEGACY_PERMISSION_MAP[legacy.trim().toLowerCase()];
    if (mapped) {
      for (const p of mapped) {
        expanded.add(p);
      }
    }
  }

  return [...expanded];
}

/**
 * Check if a permission is in the default-off set (requires explicit grant).
 */
export function isDefaultOffPermission(
  permission: CaregiverPermission,
): boolean {
  return DEFAULT_OFF_PERMISSIONS.includes(permission);
}

/**
 * Get the implied view permissions for a given permission (for authorization
 * fallback when a caller requests VIEW but holds MANAGE).
 */
export function impliedViewPermissions(
  permission: CaregiverPermission,
): CaregiverPermission[] {
  return PERMISSION_IMPLIES_VIEW[permission] ?? [];
}

/** Evaluate only explicitly granted values and documented same-domain implications. */
export function hasCaregiverPermission(
  values: readonly unknown[] | null | undefined,
  required: CaregiverPermission,
): boolean {
  return (values ?? []).some((value) => {
    const held = normalizeCaregiverPermission(value);
    return (
      held === required ||
      (!!held && impliedViewPermissions(held).includes(required))
    );
  });
}
