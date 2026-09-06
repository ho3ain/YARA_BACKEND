import { ContentCampaignPlacement } from '../enums/content-campaign.enum';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import type { ResolvedSlot } from './content-slot.service';

/**
 * One campaign card, as the app receives it.
 *
 * It carries the article's own card fields so a campaign does not have to make
 * the client fetch the article to render a teaser, and it carries the CTA the
 * backend resolved for this reader (or `null`), so a tap always goes somewhere
 * that was checked. What is *not* here: eligibility reasons about other readers,
 * an audience size (the reader has no business knowing how many others were
 * targeted), or anything about delivery.
 */
export interface CampaignReaderView {
  campaign_id: string;
  slug: string;
  name: string;
  placement: ContentCampaignPlacement;
  reason_codes: ContentReasonCode[];
  content: {
    article_id: string;
    slug: string;
    title: string;
    summary: string;
    cover_url: string | null;
    content_type: string;
    reading_minutes: number | null;
  } | null;
  cta: ResolvedSlot | null;
  matched_rule_ids: string[];
  /** So the app can render without asking a second time whether this is for it. */
  metadata: {
    activated_at: string | null;
    ends_at: string | null;
    impressions_today: number;
    impression_cap_per_user_daily: number;
  };
}
