/** Where a consent decision was made — kept so a legal dispute can be answered. */
export enum ConsentSource {
  /** The consent matrix on the legal screen. */
  SETTINGS = 'settings',
  /** First-run onboarding acceptance (`POST /auth/accept-terms`). */
  ONBOARDING = 'onboarding',
  /** Recorded by the server on the user's behalf during a migration. */
  SYSTEM_MIGRATION = 'system_migration',
}
