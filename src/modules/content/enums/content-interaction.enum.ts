/**
 * Interaction kinds recorded against content.
 *
 * Two groups matter for correctness:
 *  - `STATEFUL` kinds describe a *state* (saved, hidden, feedback). Repeating
 *    one must not accumulate rows, so they are deduplicated by a partial unique
 *    index and an upsert.
 *  - `COUNTED` kinds describe something that happened (an impression, an open).
 *    They are deduplicated per day so a user scrolling a feed repeatedly cannot
 *    generate unbounded rows, while the counter still shows real repeat volume.
 */
export enum ContentInteractionKind {
  IMPRESSION = 'IMPRESSION',
  OPEN = 'OPEN',
  READ = 'READ',
  SAVE = 'SAVE',
  UNSAVE = 'UNSAVE',
  HELPFUL = 'HELPFUL',
  NOT_HELPFUL = 'NOT_HELPFUL',
  LESS_LIKE_THIS = 'LESS_LIKE_THIS',
  /** The reader tapped a call to action; the slot tells which target it was. */
  CTA_CLICK = 'CTA_CLICK',
  /** The reader asked to see less of this, explicitly, via the hide control. */
  HIDE = 'HIDE',
  PRODUCT_CLICK = 'PRODUCT_CLICK',
  ACTION_CLICK = 'ACTION_CLICK',
  JOURNEY_START = 'JOURNEY_START',
  JOURNEY_STEP_COMPLETE = 'JOURNEY_STEP_COMPLETE',
  /**
   * Campaign telemetry. Impression/click are counted per day, the dismissal is a
   * state so a reader who dismisses once is not asked again. There is no
   * `SENT`/`DELIVERED` kind, because nothing sends: these are the only three
   * campaign facts the backend can honestly observe.
   */
  CAMPAIGN_IMPRESSION = 'CAMPAIGN_IMPRESSION',
  CAMPAIGN_CLICK = 'CAMPAIGN_CLICK',
  CAMPAIGN_DISMISS = 'CAMPAIGN_DISMISS',
}

export const CONTENT_INTERACTION_KINDS: readonly ContentInteractionKind[] = [
  ContentInteractionKind.IMPRESSION,
  ContentInteractionKind.OPEN,
  ContentInteractionKind.READ,
  ContentInteractionKind.SAVE,
  ContentInteractionKind.UNSAVE,
  ContentInteractionKind.HELPFUL,
  ContentInteractionKind.NOT_HELPFUL,
  ContentInteractionKind.LESS_LIKE_THIS,
  ContentInteractionKind.PRODUCT_CLICK,
  ContentInteractionKind.ACTION_CLICK,
  ContentInteractionKind.JOURNEY_START,
  ContentInteractionKind.JOURNEY_STEP_COMPLETE,
  ContentInteractionKind.CTA_CLICK,
  ContentInteractionKind.HIDE,
  ContentInteractionKind.CAMPAIGN_IMPRESSION,
  ContentInteractionKind.CAMPAIGN_CLICK,
  ContentInteractionKind.CAMPAIGN_DISMISS,
];

/** Kinds that target a campaign rather than an article. */
export const CAMPAIGN_INTERACTION_KINDS: readonly ContentInteractionKind[] = [
  ContentInteractionKind.CAMPAIGN_IMPRESSION,
  ContentInteractionKind.CAMPAIGN_CLICK,
  ContentInteractionKind.CAMPAIGN_DISMISS,
];

/** Kinds the frequency capping and personalisation logic reads back. */
export const SUPPRESSION_INTERACTION_KINDS: readonly ContentInteractionKind[] =
  [
    ContentInteractionKind.IMPRESSION,
    ContentInteractionKind.READ,
    ContentInteractionKind.HIDE,
    ContentInteractionKind.LESS_LIKE_THIS,
  ];

/** Kinds that describe a state, not an event. */
export const STATEFUL_INTERACTIONS: readonly ContentInteractionKind[] = [
  ContentInteractionKind.SAVE,
  ContentInteractionKind.HELPFUL,
  ContentInteractionKind.NOT_HELPFUL,
  ContentInteractionKind.LESS_LIKE_THIS,
  ContentInteractionKind.CAMPAIGN_DISMISS,
];

/** Kinds that may repeat over time and are counted per day. */
export const COUNTED_INTERACTIONS: readonly ContentInteractionKind[] = [
  ContentInteractionKind.IMPRESSION,
  ContentInteractionKind.OPEN,
  ContentInteractionKind.READ,
  ContentInteractionKind.PRODUCT_CLICK,
  ContentInteractionKind.ACTION_CLICK,
  ContentInteractionKind.JOURNEY_STEP_COMPLETE,
  ContentInteractionKind.CTA_CLICK,
  ContentInteractionKind.HIDE,
  ContentInteractionKind.CAMPAIGN_IMPRESSION,
  ContentInteractionKind.CAMPAIGN_CLICK,
];

export enum ContentInteractionSurface {
  FEED = 'FEED',
  DETAIL = 'DETAIL',
  SEARCH = 'SEARCH',
  PREVIEW = 'PREVIEW',
}
