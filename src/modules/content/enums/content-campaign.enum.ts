/**
 * Campaign foundation: what a campaign *is* in the data model, and what it
 * explicitly is not.
 *
 * A campaign here is an **eligibility decision with a window**: an audience, a
 * piece of content, a placement, and a schedule. The app asks "what is live for
 * this reader right now" and renders the answer.
 *
 * There is no delivery. No SMS, no push send, no email, no provider call, no
 * "messages sent" counter. A campaign row that claims it reached people nobody
 * contacted would be the kind of number that ends up in a decision, so the
 * vocabulary stops at state: who may see it, where, and when.
 */
export enum ContentCampaignStatus {
  DRAFT = 'DRAFT',
  READY = 'READY',
  SCHEDULED = 'SCHEDULED',
  ACTIVE = 'ACTIVE',
  PAUSED = 'PAUSED',
  COMPLETED = 'COMPLETED',
  CANCELED = 'CANCELED',
}

export const CONTENT_CAMPAIGN_STATUSES: readonly ContentCampaignStatus[] = [
  ContentCampaignStatus.DRAFT,
  ContentCampaignStatus.READY,
  ContentCampaignStatus.SCHEDULED,
  ContentCampaignStatus.ACTIVE,
  ContentCampaignStatus.PAUSED,
  ContentCampaignStatus.COMPLETED,
  ContentCampaignStatus.CANCELED,
];

/**
 * `ACTIVE` is only reachable through the activation gate (audience defined,
 * content published, window valid), and it is reachable from `SCHEDULED` only via
 * the sweep or an explicit admin activation — never by PATCHing the status. The
 * states after `ACTIVE` are terminal in one direction: a COMPLETED campaign does
 * not silently become live again; that would be a new campaign with a new audit
 * trail.
 */
export const CONTENT_CAMPAIGN_TRANSITIONS: Record<
  ContentCampaignStatus,
  readonly ContentCampaignStatus[]
> = {
  [ContentCampaignStatus.DRAFT]: [
    ContentCampaignStatus.READY,
    ContentCampaignStatus.CANCELED,
  ],
  [ContentCampaignStatus.READY]: [
    ContentCampaignStatus.DRAFT,
    ContentCampaignStatus.SCHEDULED,
    ContentCampaignStatus.ACTIVE,
    ContentCampaignStatus.CANCELED,
  ],
  [ContentCampaignStatus.SCHEDULED]: [
    ContentCampaignStatus.ACTIVE,
    ContentCampaignStatus.DRAFT,
    ContentCampaignStatus.CANCELED,
  ],
  [ContentCampaignStatus.ACTIVE]: [
    ContentCampaignStatus.PAUSED,
    ContentCampaignStatus.COMPLETED,
    ContentCampaignStatus.CANCELED,
  ],
  [ContentCampaignStatus.PAUSED]: [
    ContentCampaignStatus.ACTIVE,
    ContentCampaignStatus.COMPLETED,
    ContentCampaignStatus.CANCELED,
  ],
  [ContentCampaignStatus.COMPLETED]: [],
  [ContentCampaignStatus.CANCELED]: [],
};

export function canTransitionCampaignStatus(
  from: ContentCampaignStatus,
  to: ContentCampaignStatus,
): boolean {
  return CONTENT_CAMPAIGN_TRANSITIONS[from]?.includes(to) ?? false;
}

/** States in which a campaign is eligible to be served to a reader. */
export const CONTENT_CAMPAIGN_LIVE_STATUSES: readonly ContentCampaignStatus[] =
  [ContentCampaignStatus.ACTIVE];

/**
 * Where a campaign may be surfaced. These are slots *in the app shell*, not
 * inside an article (article placements are `ContentActionSlot`), so the two
 * systems cannot fight over the same screen space.
 */
export enum ContentCampaignPlacement {
  HOME_TOP = 'HOME_TOP',
  HOME_CARD = 'HOME_CARD',
  READER_HEADER = 'READER_HEADER',
  JOURNEY_PROMPT = 'JOURNEY_PROMPT',
  MEDICATION_SCREEN = 'MEDICATION_SCREEN',
}

export const CONTENT_CAMPAIGN_PLACEMENTS: readonly ContentCampaignPlacement[] =
  [
    ContentCampaignPlacement.HOME_TOP,
    ContentCampaignPlacement.HOME_CARD,
    ContentCampaignPlacement.READER_HEADER,
    ContentCampaignPlacement.JOURNEY_PROMPT,
    ContentCampaignPlacement.MEDICATION_SCREEN,
  ];

/**
 * The channel a campaign is *intended* for, as documentation for whoever wires a
 * provider later. Nothing in this module reads it to send anything, and the
 * values that would require a provider are deliberately not accepted as a
 * launchable configuration: `launchable_channels` is the empty set today, so a
 * campaign cannot be marked "sent".
 */
export enum ContentCampaignChannel {
  IN_APP = 'IN_APP',
}

export const CONTENT_CAMPAIGN_CHANNELS: readonly ContentCampaignChannel[] = [
  ContentCampaignChannel.IN_APP,
];

/** Channels that may be activated. Kept as a named constant so the answer is one place. */
export const LAUNCHABLE_CAMPAIGN_CHANNELS: readonly ContentCampaignChannel[] = [
  ContentCampaignChannel.IN_APP,
];
