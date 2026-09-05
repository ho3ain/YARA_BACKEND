/**
 * The four purposes shown on the legal screen, in UI order.
 *
 * ESSENTIAL is not a *choice*: it is the consent the app records as granted
 * because the product cannot run without it (account, security, the treatment
 * data the user types in). The client must therefore render it as a locked,
 * always-on row — see `consent.policy.ts` on the frontend.
 */
export enum ConsentPurpose {
  ESSENTIAL = 'essential',
  ANALYTICS = 'analytics',
  SURVEY = 'survey',
  HEALTH_DATA = 'health_data',
}

export const NON_ESSENTIAL_PURPOSES: ReadonlyArray<ConsentPurpose> = [
  ConsentPurpose.ANALYTICS,
  ConsentPurpose.SURVEY,
  ConsentPurpose.HEALTH_DATA,
];

export const ALL_PURPOSES: ReadonlyArray<ConsentPurpose> = [
  ConsentPurpose.ESSENTIAL,
  ...NON_ESSENTIAL_PURPOSES,
];
