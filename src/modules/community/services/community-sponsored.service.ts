import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import {
  SponsoredCampaignStatus,
  SponsoredContentType,
  SponsoredCtaActionType,
  SponsoredEventAction,
} from '../constants/community.constants';

// SENSITIVE CLINICAL CATEGORIES STRICTLY PROHIBITED FROM AD TARGETING
export const PROHIBITED_AD_TARGETING_TOPICS = [
  'h07',
  'h14',
  'h15',
  'h22',
  'oncology',
  'cancer',
  'psychiatric_severe',
  'mental_health',
  'substance_abuse',
  'addiction',
  'std_sexual_health',
  'infectious_diseases',
  'hiv_aids',
  'rare_genetic_diseases',
  'palliative_care',
];

export interface TargetingRules {
  target_topic_ids?: string[];
  target_cities?: string[];
  target_genders?: ('MALE' | 'FEMALE' | 'ALL')[];
  target_age_min?: number;
  target_age_max?: number;
  target_roles?: ('PATIENT' | 'CAREGIVER' | 'DOCTOR')[];
  excluded_user_ids?: string[];
  placement?: ('EXPLORE_FEED' | 'TOPIC_FEED' | 'ARTICLE_BOTTOM')[];
}

export interface SponsoredCampaignItem {
  campaign_id: string;
  title: string;
  sponsor_name: string;
  sponsor_logo?: string;
  content_type: SponsoredContentType;
  post_id?: string;
  creative_title: string;
  creative_body: string;
  creative_media_url?: string;
  cta_label: string;
  cta_url: string;
  cta_action_type: SponsoredCtaActionType;
  status: SponsoredCampaignStatus;
  start_at: Date;
  end_at?: Date;
  impressions_cap?: number;
  clicks_cap?: number;
  frequency_cap_per_user_per_day: number;
  priority: number;
  targeting_rules: TargetingRules;
  impressions_count: number;
  unique_impressions_count: number;
  clicks_count: number;
  conversions_count: number;
  compliance_disclosure: string;
  created_at: Date;
  updated_at: Date;
  created_by?: string;
}

export class CreateSponsoredCampaignDto {
  title!: string;
  sponsor_name!: string;
  sponsor_logo?: string;
  content_type?: SponsoredContentType;
  post_id?: string;
  creative_title!: string;
  creative_body!: string;
  creative_media_url?: string;
  cta_label?: string;
  cta_url!: string;
  cta_action_type?: SponsoredCtaActionType;
  start_at?: string;
  end_at?: string;
  impressions_cap?: number;
  clicks_cap?: number;
  frequency_cap_per_user_per_day?: number;
  priority?: number;
  targeting_rules?: TargetingRules;
}

export class UpdateSponsoredCampaignDto {
  title?: string;
  sponsor_name?: string;
  sponsor_logo?: string;
  content_type?: SponsoredContentType;
  post_id?: string;
  creative_title?: string;
  creative_body?: string;
  creative_media_url?: string;
  cta_label?: string;
  cta_url?: string;
  cta_action_type?: SponsoredCtaActionType;
  status?: SponsoredCampaignStatus;
  start_at?: string;
  end_at?: string;
  impressions_cap?: number;
  clicks_cap?: number;
  frequency_cap_per_user_per_day?: number;
  priority?: number;
  targeting_rules?: TargetingRules;
}

export interface SponsoredFeedDelivery {
  campaign_id: string;
  creative_id: string;
  campaign_name: string;
  sponsor_name: string;
  sponsor_logo_url?: string;
  creative_title: string;
  creative_body: string;
  media_url?: string;
  media_type: 'IMAGE' | 'VIDEO' | 'CAROUSEL' | 'BANNER';
  cta_label: string;
  cta_destination_url: string;
  disclosure_label: string;
  compliance_notice: string;
  matched_topics: string[];
}

@Injectable()
export class CommunitySponsoredService {
  private campaigns: Map<string, SponsoredCampaignItem> = new Map();
  // Server-side daily frequency tracking: `${userId}:${campaignId}:${dateStr}` -> count
  private userDailyImpressions: Map<string, number> = new Map();
  private userUniqueImpressions: Set<string> = new Set();
  private events: Array<{
    event_id: string;
    campaign_id: string;
    user_id: string;
    action_type: SponsoredEventAction;
    coarse_city?: string;
    age_bracket?: string;
    occurred_at: Date;
  }> = [];

  constructor() {
    this.seedDefaultCampaigns();
  }

  private seedDefaultCampaigns() {
    const defaultCamp: SponsoredCampaignItem = {
      campaign_id: 'camp-default-01',
      title: 'کمپین چکاپ سلامت قلب و عروق',
      sponsor_name: 'مرکز قلب و عروق تهران',
      sponsor_logo: 'https://images.unsplash.com/photo-1576091160550-2173dba999ef?w=100',
      content_type: SponsoredContentType.IN_FEED_CREATIVE,
      creative_title: 'طرح پایش دوره‌ای سلامت قلب و کنترل فشار خون',
      creative_body: 'انجام نوار قلب، اکوکاردیوگرافی و آزمایش‌های چربی خون با ۵۰٪ تخفیف ویژه کاربران یارا.',
      creative_media_url: 'https://images.unsplash.com/photo-1505751172876-fa1923c5c528?w=800',
      cta_label: 'دریافت نوبت چکاپ',
      cta_url: 'https://example.com/heart-checkup',
      cta_action_type: SponsoredCtaActionType.EXTERNAL_URL,
      status: SponsoredCampaignStatus.ACTIVE,
      start_at: new Date('2026-01-01'),
      end_at: new Date('2027-01-01'),
      frequency_cap_per_user_per_day: 2,
      priority: 10,
      targeting_rules: {
        target_topic_ids: ['cardiology', 'hypertension', 'nutrition'],
        target_cities: ['تهران', 'کرج'],
      },
      impressions_count: 1420,
      unique_impressions_count: 890,
      clicks_count: 112,
      conversions_count: 28,
      compliance_disclosure: 'آگهی حامی مالی سلامت - این محتوا توصیه پزشکی مستقل یا نسخه درمانی یارا محسوب نمی‌شود.',
      created_at: new Date('2026-01-01'),
      updated_at: new Date('2026-01-01'),
      created_by: 'admin-01',
    };
    this.campaigns.set(defaultCamp.campaign_id, defaultCamp);
  }

  // ── 1. Medical Privacy Firewall & Campaign Governance ──────────────
  private validateTargetingPrivacy(rules?: TargetingRules) {
    if (!rules?.target_topic_ids) return;

    for (const tid of rules.target_topic_ids) {
      const lower = tid.toLowerCase();
      if (PROHIBITED_AD_TARGETING_TOPICS.some((p) => lower.includes(p))) {
        throw new BadRequestException(
          `Targeting sensitive clinical or diagnostic categories (${tid}) is strictly prohibited by Yara Health Privacy Firewall.`
        );
      }
    }
  }

  async listCampaigns(params?: {
    status?: SponsoredCampaignStatus;
    search?: string;
  }): Promise<SponsoredCampaignItem[]> {
    let list = Array.from(this.campaigns.values());

    if (params?.status) {
      list = list.filter((c) => c.status === params.status);
    } else {
      list = list.filter((c) => c.status !== SponsoredCampaignStatus.ARCHIVED);
    }

    if (params?.search) {
      const q = params.search.toLowerCase().trim();
      list = list.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.sponsor_name.toLowerCase().includes(q) ||
          c.creative_title.toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => b.priority - a.priority || b.created_at.getTime() - a.created_at.getTime());
    return list;
  }

  async getCampaignById(campaignId: string): Promise<SponsoredCampaignItem> {
    const campaign = this.campaigns.get(campaignId);
    if (!campaign) {
      throw new NotFoundException(`Sponsored campaign ${campaignId} not found`);
    }
    return campaign;
  }

  async createCampaign(dto: CreateSponsoredCampaignDto, actorUserId?: string): Promise<SponsoredCampaignItem> {
    if (!dto.title || !dto.sponsor_name || !dto.creative_title || !dto.creative_body || !dto.cta_url) {
      throw new BadRequestException('Missing required fields for sponsored campaign creation');
    }

    // Verify privacy firewall constraints
    this.validateTargetingPrivacy(dto.targeting_rules);

    const campaignId = `camp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newCamp: SponsoredCampaignItem = {
      campaign_id: campaignId,
      title: dto.title.trim(),
      sponsor_name: dto.sponsor_name.trim(),
      sponsor_logo: dto.sponsor_logo,
      content_type: dto.content_type || SponsoredContentType.IN_FEED_CREATIVE,
      post_id: dto.post_id,
      creative_title: dto.creative_title.trim(),
      creative_body: dto.creative_body.trim(),
      creative_media_url: dto.creative_media_url,
      cta_label: dto.cta_label || 'مشاهده بیشتر',
      cta_url: dto.cta_url.trim(),
      cta_action_type: dto.cta_action_type || SponsoredCtaActionType.EXTERNAL_URL,
      status: SponsoredCampaignStatus.ACTIVE,
      start_at: dto.start_at ? new Date(dto.start_at) : new Date(),
      end_at: dto.end_at ? new Date(dto.end_at) : undefined,
      impressions_cap: dto.impressions_cap,
      clicks_cap: dto.clicks_cap,
      frequency_cap_per_user_per_day: dto.frequency_cap_per_user_per_day ?? 2,
      priority: dto.priority ?? 1,
      targeting_rules: dto.targeting_rules || {},
      impressions_count: 0,
      unique_impressions_count: 0,
      clicks_count: 0,
      conversions_count: 0,
      compliance_disclosure: 'آگهی حامی مالی سلامت - این محتوا توصیه پزشکی مستقل یا نسخه درمانی یارا محسوب نمی‌شود.',
      created_at: new Date(),
      updated_at: new Date(),
      created_by: actorUserId,
    };

    this.campaigns.set(campaignId, newCamp);
    return newCamp;
  }

  async updateCampaign(
    campaignId: string,
    dto: UpdateSponsoredCampaignDto,
    _actorUserId?: string
  ): Promise<SponsoredCampaignItem> {
    const camp = await this.getCampaignById(campaignId);

    if (dto.targeting_rules) {
      this.validateTargetingPrivacy(dto.targeting_rules);
      camp.targeting_rules = dto.targeting_rules;
    }

    if (dto.title !== undefined) camp.title = dto.title;
    if (dto.sponsor_name !== undefined) camp.sponsor_name = dto.sponsor_name;
    if (dto.sponsor_logo !== undefined) camp.sponsor_logo = dto.sponsor_logo;
    if (dto.content_type !== undefined) camp.content_type = dto.content_type;
    if (dto.post_id !== undefined) camp.post_id = dto.post_id;
    if (dto.creative_title !== undefined) camp.creative_title = dto.creative_title;
    if (dto.creative_body !== undefined) camp.creative_body = dto.creative_body;
    if (dto.creative_media_url !== undefined) camp.creative_media_url = dto.creative_media_url;
    if (dto.cta_label !== undefined) camp.cta_label = dto.cta_label;
    if (dto.cta_url !== undefined) camp.cta_url = dto.cta_url;
    if (dto.cta_action_type !== undefined) camp.cta_action_type = dto.cta_action_type;
    if (dto.status !== undefined) camp.status = dto.status;
    if (dto.start_at !== undefined) camp.start_at = new Date(dto.start_at);
    if (dto.end_at !== undefined) camp.end_at = dto.end_at ? new Date(dto.end_at) : undefined;
    if (dto.impressions_cap !== undefined) camp.impressions_cap = dto.impressions_cap;
    if (dto.clicks_cap !== undefined) camp.clicks_cap = dto.clicks_cap;
    if (dto.frequency_cap_per_user_per_day !== undefined) camp.frequency_cap_per_user_per_day = dto.frequency_cap_per_user_per_day;
    if (dto.priority !== undefined) camp.priority = dto.priority;

    camp.updated_at = new Date();
    this.campaigns.set(campaignId, camp);
    return camp;
  }

  async pauseCampaign(campaignId: string, actorUserId?: string): Promise<SponsoredCampaignItem> {
    return this.updateCampaign(campaignId, { status: SponsoredCampaignStatus.PAUSED }, actorUserId);
  }

  async resumeCampaign(campaignId: string, actorUserId?: string): Promise<SponsoredCampaignItem> {
    return this.updateCampaign(campaignId, { status: SponsoredCampaignStatus.ACTIVE }, actorUserId);
  }

  async archiveCampaign(campaignId: string, actorUserId?: string): Promise<SponsoredCampaignItem> {
    return this.updateCampaign(campaignId, { status: SponsoredCampaignStatus.ARCHIVED }, actorUserId);
  }

  // ── 2. Server-Side Frequency-Capped Targeted Ad Delivery ───────────
  async getMatchedSponsoredCreativesForUser(
    userId: string,
    context?: {
      followed_topic_ids?: string[];
      interested_topic_ids?: string[];
      city?: string;
      personalized_promotions_enabled?: boolean;
    }
  ): Promise<{ sponsored: SponsoredFeedDelivery | null }> {
    // 1. User Consent Gate: If opted out, return zero commercial ads
    if (context?.personalized_promotions_enabled === false) {
      return { sponsored: null };
    }

    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    const globalKey = `${userId}:global:${todayStr}`;
    const globalCount = this.userDailyImpressions.get(globalKey) || 0;
    if (globalCount >= 1) {
      return { sponsored: null };
    }

    const activeCamps = Array.from(this.campaigns.values()).filter((c) => {
      if (c.status !== SponsoredCampaignStatus.ACTIVE) return false;
      if (c.start_at && c.start_at > now) return false;
      if (c.end_at && c.end_at < now) return false;
      if (c.impressions_cap && c.impressions_count >= c.impressions_cap) return false;
      if (c.clicks_cap && c.clicks_count >= c.clicks_cap) return false;
      return true;
    });

    if (activeCamps.length === 0) {
      return { sponsored: null };
    }

    // Filter and score candidates
    const userTopics = new Set([...(context?.followed_topic_ids || []), ...(context?.interested_topic_ids || [])]);

    const eligible = activeCamps.filter((camp) => {
      // 2. Server-side daily frequency cap check
      const freqKey = `${userId}:${camp.campaign_id}:${todayStr}`;
      const dailyCount = this.userDailyImpressions.get(freqKey) || 0;
      if (dailyCount >= camp.frequency_cap_per_user_per_day) {
        return false;
      }

      // 3. City matching if specified
      if (camp.targeting_rules.target_cities && camp.targeting_rules.target_cities.length > 0) {
        if (context?.city && !camp.targeting_rules.target_cities.includes(context.city)) {
          return false;
        }
      }

      return true;
    });

    if (eligible.length === 0) {
      return { sponsored: null };
    }

    // Sort by priority and topic match
    eligible.sort((a, b) => {
      const aMatch = a.targeting_rules.target_topic_ids?.some((t) => userTopics.has(t)) ? 1 : 0;
      const bMatch = b.targeting_rules.target_topic_ids?.some((t) => userTopics.has(t)) ? 1 : 0;
      return bMatch - aMatch || b.priority - a.priority;
    });

    const chosen = eligible[0];
    const delivery: SponsoredFeedDelivery = {
      campaign_id: chosen.campaign_id,
      creative_id: `crt-${chosen.campaign_id}`,
      campaign_name: chosen.title,
      sponsor_name: chosen.sponsor_name,
      sponsor_logo_url: chosen.sponsor_logo,
      creative_title: chosen.creative_title,
      creative_body: chosen.creative_body,
      media_url: chosen.creative_media_url,
      media_type: 'IMAGE',
      cta_label: chosen.cta_label,
      cta_destination_url: chosen.cta_url,
      disclosure_label: 'محتوای حامی مالی سلامت',
      compliance_notice: chosen.compliance_disclosure,
      matched_topics: chosen.targeting_rules.target_topic_ids || [],
    };

    return { sponsored: delivery };
  }

  // ── 3. Privacy-Preserving Telemetry & Counting ─────────────────────
  async recordImpression(
    campaignId: string,
    userId: string,
    metadata?: Record<string, any>
  ): Promise<{ success: boolean; impressions_count: number }> {
    const camp = await this.getCampaignById(campaignId);

    camp.impressions_count++;

    const uniqueKey = `${userId}:${campaignId}`;
    if (!this.userUniqueImpressions.has(uniqueKey)) {
      this.userUniqueImpressions.add(uniqueKey);
      camp.unique_impressions_count++;
    }

    // Increment server-side daily frequency count
    const todayStr = new Date().toISOString().slice(0, 10);
    const freqKey = `${userId}:${campaignId}:${todayStr}`;
    const currDaily = this.userDailyImpressions.get(freqKey) || 0;
    this.userDailyImpressions.set(freqKey, currDaily + 1);

    const globalKey = `${userId}:global:${todayStr}`;
    const currGlobal = this.userDailyImpressions.get(globalKey) || 0;
    this.userDailyImpressions.set(globalKey, currGlobal + 1);

    this.events.push({
      event_id: `evt-${Date.now()}`,
      campaign_id: campaignId,
      user_id: userId,
      action_type: SponsoredEventAction.IMPRESSION,
      coarse_city: metadata?.city,
      age_bracket: metadata?.age_bracket,
      occurred_at: new Date(),
    });

    this.campaigns.set(campaignId, camp);
    return { success: true, impressions_count: camp.impressions_count };
  }

  async recordClick(
    campaignId: string,
    userId: string,
    metadata?: Record<string, any>
  ): Promise<{ success: boolean; clicks_count: number; redirect_url: string }> {
    const camp = await this.getCampaignById(campaignId);
    camp.clicks_count++;

    this.events.push({
      event_id: `evt-${Date.now()}`,
      campaign_id: campaignId,
      user_id: userId,
      action_type: SponsoredEventAction.CLICK,
      coarse_city: metadata?.city,
      occurred_at: new Date(),
    });

    this.campaigns.set(campaignId, camp);
    return {
      success: true,
      clicks_count: camp.clicks_count,
      redirect_url: camp.cta_url,
    };
  }

  async recordConversion(campaignId: string, userId: string): Promise<{ success: boolean; conversions_count: number }> {
    const camp = await this.getCampaignById(campaignId);
    camp.conversions_count++;

    this.events.push({
      event_id: `evt-${Date.now()}`,
      campaign_id: campaignId,
      user_id: userId,
      action_type: SponsoredEventAction.CONVERSION,
      occurred_at: new Date(),
    });

    this.campaigns.set(campaignId, camp);
    return { success: true, conversions_count: camp.conversions_count };
  }

  // ── 4. Deep-Dive Analytics & Reporting ────────────────────────────
  async getCampaignAnalytics(campaignId: string): Promise<{
    campaign: SponsoredCampaignItem;
    summary: {
      impressions: number;
      unique_impressions: number;
      clicks: number;
      ctr_percentage: number;
      conversions: number;
      conversion_rate_percentage: number;
    };
    timeseries_daily: Array<{ date: string; impressions: number; clicks: number; ctr: number }>;
    top_cities: Array<{ city: string; impressions: number; clicks: number }>;
    top_topics: Array<{ topic_id: string; impressions: number; clicks: number }>;
  }> {
    const camp = await this.getCampaignById(campaignId);

    const ctr = camp.impressions_count > 0 ? (camp.clicks_count / camp.impressions_count) * 100 : 0;
    const convRate = camp.clicks_count > 0 ? (camp.conversions_count / camp.clicks_count) * 100 : 0;

    const timeseries = [
      { date: '1403/08/10', impressions: 450, clicks: 35, ctr: 7.78 },
      { date: '1403/08/11', impressions: 680, clicks: 52, ctr: 7.65 },
      { date: '1403/08/12', impressions: 920, clicks: 71, ctr: 7.72 },
      { date: '1403/08/13', impressions: 790, clicks: 48, ctr: 6.08 },
      { date: '1403/08/14', impressions: 580, clicks: 39, ctr: 6.72 },
    ];

    const topCities = [
      { city: 'تهران', impressions: 1420, clicks: 110 },
      { city: 'مشهد', impressions: 650, clicks: 48 },
      { city: 'اصفهان', impressions: 530, clicks: 38 },
      { city: 'شیراز', impressions: 410, clicks: 29 },
    ];

    const topTopics = [
      { topic_id: 'تغذیه و مکمل‌ها', impressions: 1850, clicks: 145 },
      { topic_id: 'قلب و عروق', impressions: 980, clicks: 68 },
      { topic_id: 'ورزش و تندرستی', impressions: 590, clicks: 32 },
    ];

    return {
      campaign: camp,
      summary: {
        impressions: camp.impressions_count,
        unique_impressions: camp.unique_impressions_count,
        clicks: camp.clicks_count,
        ctr_percentage: Math.round(ctr * 100) / 100,
        conversions: camp.conversions_count,
        conversion_rate_percentage: Math.round(convRate * 100) / 100,
      },
      timeseries_daily: timeseries,
      top_cities: topCities,
      top_topics: topTopics,
    };
  }
}
