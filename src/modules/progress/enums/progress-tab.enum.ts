import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';

/**
 * Tabs of the Health Progress dashboard.
 *
 * Each tab maps 1:1 to a domain module and, for caregivers, to a
 * `CaregiverPermission` (see `PROGRESS_TAB_PERMISSIONS`). The mapping lives
 * here so the aggregation service, the PDF export builder and the share-code
 * scope cannot drift apart from the authorization model.
 */
export enum ProgressTab {
  MEDICATIONS = 'medications',
  MEASUREMENTS = 'measurements',
  ACTIVITIES = 'activities',
  SYMPTOMS = 'symptoms',
}

export const PROGRESS_TABS: ProgressTab[] = [
  ProgressTab.MEDICATIONS,
  ProgressTab.MEASUREMENTS,
  ProgressTab.ACTIVITIES,
  ProgressTab.SYMPTOMS,
];

/** Canonical permission required to read a tab (self bypasses this check). */
export const PROGRESS_TAB_PERMISSIONS: Record<
  ProgressTab,
  CaregiverPermission
> = {
  [ProgressTab.MEDICATIONS]: CaregiverPermission.VIEW_MEDICATIONS,
  [ProgressTab.MEASUREMENTS]: CaregiverPermission.VIEW_MEASUREMENTS,
  [ProgressTab.ACTIVITIES]: CaregiverPermission.VIEW_ACTIVITIES,
  [ProgressTab.SYMPTOMS]: CaregiverPermission.VIEW_SYMPTOMS,
};

export function normalizeProgressTab(value: unknown): ProgressTab | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  const known: string[] = PROGRESS_TABS;
  return known.includes(normalized) ? (normalized as ProgressTab) : null;
}
