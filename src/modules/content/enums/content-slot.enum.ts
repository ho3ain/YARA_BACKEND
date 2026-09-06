/**
 * Content Action Slots: an in-article placement that can hold any of several
 * kinds of follow-up, not only a product. The type is deliberately wider than
 * commerce so that a slot can point at a reminder, a health record, a journey
 * or a profile step, and so that "no offer" (`NONE`) is an explicit option
 * rather than a slot with an empty product.
 */
export enum ContentActionKind {
  PRODUCT = 'PRODUCT',
  ACTION = 'ACTION',
  JOURNEY = 'JOURNEY',
  TREATMENT = 'TREATMENT',
  REMINDER = 'REMINDER',
  HEALTH_RECORD = 'HEALTH_RECORD',
  PROFILE = 'PROFILE',
  CUSTOM_CONTENT = 'CUSTOM_CONTENT',
  NONE = 'NONE',
}

export const CONTENT_ACTION_KINDS: readonly ContentActionKind[] = [
  ContentActionKind.PRODUCT,
  ContentActionKind.ACTION,
  ContentActionKind.JOURNEY,
  ContentActionKind.TREATMENT,
  ContentActionKind.REMINDER,
  ContentActionKind.HEALTH_RECORD,
  ContentActionKind.PROFILE,
  ContentActionKind.CUSTOM_CONTENT,
  ContentActionKind.NONE,
];

export enum ContentSlotPosition {
  AFTER_INTRO = 'AFTER_INTRO',
  MID_ARTICLE = 'MID_ARTICLE',
  END = 'END',
}

/** MVP cap, enforced in the service and asserted in tests. */
export const MAX_ACTIVE_SLOTS_PER_ARTICLE = 3;

/**
 * A slot's fallback is a *decision the backend takes* when the primary target
 * is not eligible for this user — the client never has to guess whether the
 * product it was offered is still valid.
 */
export const CONTENT_FALLBACK_ACTIONS: readonly ContentActionKind[] = [
  ContentActionKind.REMINDER,
  ContentActionKind.PROFILE,
  ContentActionKind.HEALTH_RECORD,
  ContentActionKind.JOURNEY,
  ContentActionKind.ACTION,
  ContentActionKind.NONE,
];
