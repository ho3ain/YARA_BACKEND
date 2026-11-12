import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThanOrEqual, Repository } from 'typeorm';

import { ContentArticle } from '../entities/content-article.entity';
import {
  ContentArticleCondition,
  ContentArticleHealthGoal,
  ContentArticleMedication,
  ContentArticleSymptom,
  ContentArticleTag,
  ContentArticleTopic,
  ContentArticleTreatmentStage,
} from '../entities/content-article-link.entity';
import { ContentAudienceRule } from '../entities/content-audience-rule.entity';
import { ContentSegment } from '../entities/content-segment.entity';
import { composeAudienceRules } from '../rules/audience-rule.composition';
import { ContentCampaignReaderService } from './content-campaign-reader.service';
import { ContentArticleJourney } from '../entities/content-journey.entity';
import { ContentProduct } from '../entities/content-product.entity';
import { ContentTreatmentStage } from '../entities/content-taxonomy.entity';
import {
  ContentArticleStatus,
  CONTENT_VISIBLE_STATUSES,
  type ContentArticleType,
} from '../enums/content-status.enum';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import { ContentAudienceSubjectService } from './content-audience-subject.service';
import { ContentEligibilityService } from './content-eligibility.service';
import { ContentInteractionService } from './content-interaction.service';
import { ContentPreferenceService } from './content-preference.service';
import { ContentProductService } from './content-product.service';
import {
  ContentRankingService,
  type RankingCandidate,
} from './content-ranking.service';
import { ContentSlotService, type ResolvedSlot } from './content-slot.service';
import { ContentArticleService } from './content-article.service';

/**
 * The personalised feed, decided here rather than on the device.
 *
 * The pipeline is fixed and it runs in this order:
 *
 *   1. candidate generation — published, due, right language, capped window
 *   2. eligibility — the reader must be inside an INCLUDE rule (or the article
 *      is untargeted editorial), and must not be blocked by an EXCLUDE rule
 *   3. safety/exclusion filtering — hidden articles, less-like articles, and
 *      anything the reader's own rules exclude, before any score is computed
 *   4. scoring — health relevance first, product last, capped
 *   5. diversity — at most N cards per topic
 *   6. frequency capping — per article and per day, from real impressions
 *   7. final ranking + page cut
 *
 * Steps 2 and 3 come before 4 on purpose: a score must never be able to rescue
 * content the reader is excluded from. And the page is cut last, so a client
 * asking for five cards gets five cards that passed everything, not five cards
 * of which three were then dropped.
 */
export const FEED_DEFAULT_LIMIT = 5;
export const FEED_MIN_LIMIT = 3;
export const FEED_MAX_LIMIT = 7;
/** How far back the candidate window reaches before scoring decides the page. */
const FEED_CANDIDATE_WINDOW = 120;

/**
 * One feed card, as the API contract §30 defines it.
 *
 * The shape is deliberately "render-ready": everything the app needs to draw the
 * card and to know whether the reader may act on it is inside this object, so a
 * tap never has to go and ask a second endpoint whether the offer is still valid.
 * `actions` is the flat list of buttons for clients that ignore article
 * positions; `slots` is the same resolution keyed by position for clients that
 * place them inside the article. Both come from one evaluation — `ContentSlotService
 * .resolveForReader` — and a fallback that the backend already applied, so the
 * card cannot show a product the pharmacy cannot honour.
 *
 * `reason_code` is the single primary reason (the one the ranking actually
 * produced first) and `reason_codes` the full list; `content_type` is repeated at
 * the top level because the card layout keys off it before the body is fetched.
 * Every value here is a code or a number — there is no Persian string in this
 * response, and there never will be.
 */
/**
 * The article as a reader may receive it: the editorial row with the author relation
 * removed.
 *
 * `assemble()` loads `author` because the admin surface shows byline and reviewer
 * information, and `User` is an account row — `email`, `phone_number`, `password_hash`,
 * `salt`, terms and locale settings. Returned verbatim to a reader's device, that is a
 * credential store over the wire to anyone who can read an article. The reader needs no
 * author object to read an article, and `author_user_id` (a column on the article, not a
 * join) stays for the surfaces that legitimately reference who wrote it, so dropping the
 * relation loses nothing on the client and removes the exposure entirely.
 *
 * Pure and exported so the boundary itself can be tested, rather than being asserted only
 * through an endpoint that needs a database.
 */
export function toReaderArticlePayload<A extends { author?: unknown }>(
  article: A,
): Omit<A, 'author'> {
  const { author: _author, ...rest } = article;
  return rest;
}

/**
 * What `GET /content/articles/:id` ships as `content`: the assembled article, minus the
 * editorial targeting rules, minus the author relation.
 */
export type ReaderContentAssembly = Omit<
  Awaited<ReturnType<ContentArticleService['assemble']>>,
  'article'
> & { article: Omit<ContentArticle, 'author'> };

export interface FeedItem {
  content: {
    id: string;
    slug: string;
    title: string;
    summary: string;
    cover_url: string | null;
    language: string;
    content_type: ContentArticleType;
    reading_minutes: number | null;
    published_at: Date | null;
    topic: { id: string; name: string; slug: string } | null;
    tags: string[];
  };
  content_type: ContentArticleType;
  reason_code: ContentReasonCode;
  reason_codes: ContentReasonCode[];
  actions: Array<{
    slot_id: string;
    kind: string;
    title: string;
    description: string | null;
    target: Record<string, unknown> | null;
    fallback_used: boolean;
    fallback_reason: string | null;
  }>;
  slots: ResolvedSlot[];
  product: { medication_id: string; eligible: boolean } | null;
  journey: { id: string; name: string; next_step_day: number | null } | null;
  /** Set when the article is what an active campaign is pointing at. */
  campaign: { campaign_id: string; slug: string; placement: string } | null;
  metadata: {
    enabled: boolean;
    score: number;
    factors: Record<string, number>;
    matched_rule_ids: string[];
    candidate_position: number;
    diversity_group: { topic_id: string | null; content_type: string };
  };
}

export interface FeedPage {
  items: FeedItem[];
  page: number;
  limit: number;
  has_more: boolean;
  generated_at: string;
  /** So a client can tell a quiet day from a broken ranking. */
  candidate_count: number;
  excluded_count: number;
  /** Articles the reader hid or pushed away, removed before anything else ran. */
  blocked_count: number;
  /** Held back because the reader has already seen them inside the cooldown. */
  seen_held_back_count: number;
  /** The thresholds that were in force, so a support answer does not need code. */
  policy: {
    diversity_max_per_topic: number;
    diversity_max_per_content_type: number;
    seen_cooldown_days: number;
    per_article_daily_cap: number;
    daily_impression_cap: number;
    max_active_slots: number;
  };
}

@Injectable()
export class ContentFeedService {
  constructor(
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    private readonly articlesService: ContentArticleService,
    @InjectRepository(ContentAudienceRule)
    private readonly rules: Repository<ContentAudienceRule>,
    @InjectRepository(ContentSegment)
    private readonly segments: Repository<ContentSegment>,
    @InjectRepository(ContentArticleTopic)
    private readonly topicLinks: Repository<ContentArticleTopic>,
    @InjectRepository(ContentArticleTag)
    private readonly tagLinks: Repository<ContentArticleTag>,
    @InjectRepository(ContentArticleCondition)
    private readonly conditionLinks: Repository<ContentArticleCondition>,
    @InjectRepository(ContentArticleMedication)
    private readonly medicationLinks: Repository<ContentArticleMedication>,
    @InjectRepository(ContentArticleSymptom)
    private readonly symptomLinks: Repository<ContentArticleSymptom>,
    @InjectRepository(ContentArticleHealthGoal)
    private readonly goalLinks: Repository<ContentArticleHealthGoal>,
    @InjectRepository(ContentArticleTreatmentStage)
    private readonly stageLinks: Repository<ContentArticleTreatmentStage>,
    @InjectRepository(ContentTreatmentStage)
    private readonly stageTaxonomy: Repository<ContentTreatmentStage>,
    @InjectRepository(ContentArticleJourney)
    private readonly journeyLinks: Repository<ContentArticleJourney>,
    @InjectRepository(ContentProduct)
    private readonly products: Repository<ContentProduct>,
    private readonly subjects: ContentAudienceSubjectService,
    private readonly eligibility: ContentEligibilityService,
    private readonly ranking: ContentRankingService,
    private readonly interactions: ContentInteractionService,
    private readonly preferences: ContentPreferenceService,
    private readonly productEligibility: ContentProductService,
    private readonly slots: ContentSlotService,
    private readonly campaigns: ContentCampaignReaderService,
  ) {}

  async forUser(params: {
    user_id: string;
    role: string;
    page?: number;
    limit?: number;
    /** Preview mode: an admin asks what a given reader would see, live. */
    as_user_id?: string | null;
    include_unpublished?: boolean;
  }): Promise<FeedPage> {
    const readerId = params.as_user_id ?? params.user_id;
    const now = new Date();
    const page = Math.max(1, Number(params.page ?? 1));
    const limit = Math.min(
      FEED_MAX_LIMIT,
      Math.max(FEED_MIN_LIMIT, Number(params.limit ?? FEED_DEFAULT_LIMIT)),
    );

    const [subject, settings, blocked, impressions] = await Promise.all([
      this.subjects.build(readerId),
      this.preferences.settingsFor(readerId),
      this.preferences.blockedArticleIds(readerId),
      this.interactions.impressionsToday(readerId),
    ]);
    const personalization = settings.personalization_enabled;

    const statuses = params.include_unpublished
      ? ([
          ContentArticleStatus.PUBLISHED,
          ContentArticleStatus.SCHEDULED,
          ContentArticleStatus.APPROVED,
        ] as ContentArticleStatus[])
      : ([...CONTENT_VISIBLE_STATUSES] as ContentArticleStatus[]);

    const candidates = await this.articles.find({
      where: {
        status: In(statuses),
        ...(params.include_unpublished
          ? {}
          : { published_at: LessThanOrEqual(now) }),
      },
      order: { published_at: 'DESC' },
      take: FEED_CANDIDATE_WINDOW,
    });

    const languagePreferred = subject.user.preferred_language ?? 'fa';
    const inLanguage = candidates.filter(
      (article) => article.language === languagePreferred,
    );
    const langPool = inLanguage.length ? inLanguage : candidates;
    // Hidden-by-the-reader content leaves the candidate set entirely: it is not
    // an eligibility question to answer per article, and evaluating rules against
    // content the reader asked never to see again would put their own signals in
    // the path of a filter that has no reason to look at them.
    const blockedSet = new Set(blocked);
    const pool = langPool.filter((article) => !blockedSet.has(article.id));

    const ids = pool.map((article) => article.id);
    if (!ids.length) {
      return {
        items: [],
        page,
        limit,
        has_more: false,
        generated_at: now.toISOString(),
        candidate_count: 0,
        excluded_count: 0,
        blocked_count: 0,
        seen_held_back_count: 0,
        policy: await this.policySnapshot(settings),
      };
    }

    const [
      rulesRows,
      segmentRows,
      topicRows,
      tagRows,
      conditionRows,
      medicationRows,
      symptomRows,
      goalRows,
      stageRows,
      journeyRows,
      productRows,
    ] = await Promise.all([
      this.rules.find({
        where: { subject_type: 'CONTENT_ARTICLE', subject_id: In(ids) },
      }),
      this.loadSegments(pool),
      this.topicLinks.find({
        where: { article_id: In(ids) },
        relations: { topic: true },
      }),
      this.tagLinks.find({
        where: { article_id: In(ids) },
        relations: { tag: true },
      }),
      this.conditionLinks.find({ where: { article_id: In(ids) } }),
      this.medicationLinks.find({ where: { article_id: In(ids) } }),
      this.symptomLinks.find({ where: { article_id: In(ids) } }),
      this.goalLinks.find({ where: { article_id: In(ids) } }),
      this.stageLinks.find({
        where: { article_id: In(ids) },
        relations: { stage: true },
      }),
      this.journeyLinks.find({
        where: { article_id: In(ids) },
        relations: { journey: true },
      }),
      this.products.find({ where: { article_id: In(ids), enabled: true } }),
    ] as const);

    // One pass per link table, keyed by article, so assembling a page of five
    // cards costs a dozen queries instead of a hundred and twenty.
    const rulesByArticle = bySubject(rulesRows);
    const topicLinks = byArticle(topicRows);
    const tagLinks = byArticle(tagRows);
    const conditionLinks = byArticle(conditionRows);
    const medicationLinks = byArticle(medicationRows);
    const symptomLinks = byArticle(symptomRows);
    const goalLinks = byArticle(goalRows);
    const stageLinks = byArticle(stageRows);
    const journeyLinks = byArticle(journeyRows);
    const products = productRows;

    const eligibilityByArticle = new Map<
      string,
      ReturnType<ContentEligibilityService['evaluate']>
    >();
    for (const article of pool) {
      // The audience is the article's own rules plus the segment it inherits,
      // composed by the shared helper — the same call a campaign makes.
      const audience = composeAudienceRules({
        own: rulesByArticle.get(article.id) ?? [],
        segment: article.segment_id
          ? (segmentRows.get(article.segment_id) ?? null)
          : null,
        origin: 'ARTICLE',
      });
      // `article_id` is part of the subject for facts that only mean something
      // in relation to one piece of content (less-like-this on this exact card).
      eligibilityByArticle.set(
        article.id,
        this.eligibility.evaluate(
          {
            ...subject,
            content: { ...subject.content, article_id: article.id },
          },
          audience,
          now,
        ),
      );
    }

    const eligibilityMap =
      await this.productEligibility.eligibilityFor(products);
    const stageCodes = new Map(
      (await this.stageTaxonomy.find()).map((stage) => [
        stage.id,
        stage.code.toUpperCase(),
      ]),
    );
    const journeyIds = new Map(
      ids.map((id) => [
        id,
        (journeyLinks.get(id) ?? []).map((link) => link.journey_id),
      ]),
    );

    const scored: Array<RankingCandidate & { article: ContentArticle }> = [];
    let excluded = 0;

    for (const article of pool) {
      const decision = eligibilityByArticle.get(article.id);
      if (!decision?.eligible) {
        excluded += 1;
        continue;
      }

      const articleTopicLinks = topicLinks.get(article.id) ?? [];
      const candidate: RankingCandidate & { article: ContentArticle } = {
        article_id: article.id,
        topic_ids: articleTopicLinks.map((link) => link.topic_id),
        medication_ids: (medicationLinks.get(article.id) ?? []).map(
          (link) => link.medication_id,
        ),
        condition_ids: (conditionLinks.get(article.id) ?? []).map(
          (link) => link.condition_id,
        ),
        symptom_ids: (symptomLinks.get(article.id) ?? []).map(
          (link) => link.symptom_id,
        ),
        treatment_stage_codes: (stageLinks.get(article.id) ?? [])
          .map((link) => stageCodes.get(link.stage_id))
          .filter((code): code is string => Boolean(code)),
        health_goal_ids: (goalLinks.get(article.id) ?? []).map(
          (link) => link.health_goal_id,
        ),
        journey_ids: journeyIds.get(article.id) ?? [],
        content_type: article.content_type,
        behavior_contexts: article.behavior_context ?? [],
        in_season: inSeasonalWindow(article, now),
        has_eligible_product: (
          productsByArticle(products).get(article.id) ?? []
        ).some((product) => eligibilityMap.get(product.id)?.eligible),
        language: article.language,
        published_at: article.published_at,
        editorial_boost: 0,
        article,
      };
      scored.push(candidate);
    }

    const policy = await this.ranking.resolveWeights();
    const recentlySeen = await this.interactions.recentlySeenArticleIds(
      readerId,
      policy.seen_cooldown_days,
    );

    const ranked = scored
      .map((entry) => ({
        entry,
        score: this.ranking.score(entry, subject, policy.weights, {
          recency_half_life_days: policy.recency_half_life_days,
          now,
          personalization_enabled: personalization,
        }),
      }))
      .sort(
        (left, right) =>
          right.score.score - left.score.score ||
          (right.entry.article.published_at?.getTime() ?? 0) -
            (left.entry.article.published_at?.getTime() ?? 0),
      );

    const capped = this.ranking.applyFrequencyCap(
      scored,
      impressions,
      {
        per_article_daily_cap: settings.per_article_daily_cap,
        daily_impression_cap: settings.daily_impression_cap,
      },
      { recently_seen_ids: recentlySeen },
    );
    const cappedIds = new Set(capped.map((entry) => entry.article_id));
    const afterCap = ranked.filter((row) =>
      cappedIds.has(row.entry.article_id),
    );
    const heldBack = ranked.length - afterCap.length;

    const diverseEntries = this.ranking.applyDiversity(
      afterCap.map((row) => row.entry),
      {
        max_per_topic: policy.diversity_max_per_topic,
        max_per_content_type: policy.diversity_max_per_content_type,
        max_per_journey: 1,
      },
    );
    const diverseIds = new Set(diverseEntries.map((entry) => entry.article_id));
    // The ranked wrapper objects survive; diversity only decides which survive.
    const diverse = afterCap.filter((row) =>
      diverseIds.has(row.entry.article_id),
    );

    const picked = diverse.slice((page - 1) * limit, page * limit);

    // One campaign pass for the whole page, not one per card: a campaign that
    // points at one of these articles decorates that card, and no article gets a
    // campaign label the reader is not actually eligible for.
    const campaignViews = await this.campaigns.forReader({
      user_id: readerId,
      limit: 10,
      now,
    });
    const campaignByArticle = new Map(
      campaignViews.items
        .filter((item) => item.content)
        .map((item) => [item.content?.article_id as string, item]),
    );

    const items: FeedItem[] = [];
    for (const [position, row] of picked.entries()) {
      const article = row.entry.article;
      const score = row.score;
      const articleTopics = topicLinks.get(article.id) ?? [];
      const articleTopic =
        articleTopics.find((link) => link.is_primary)?.topic ??
        articleTopics[0]?.topic;
      const articleProduct = (productsByArticle(products).get(article.id) ??
        [])[0];
      const productInfo = articleProduct
        ? {
            medication_id: articleProduct.medication_id,
            eligible: Boolean(eligibilityMap.get(articleProduct.id)?.eligible),
          }
        : null;
      const journey = (journeyLinks.get(article.id) ?? [])[0]?.journey;

      const readerSubject = {
        ...subject,
        content: { ...subject.content, article_id: article.id },
      };
      const slots = await this.slots.resolveForReader(
        article.id,
        readerSubject,
        now,
      );
      const campaign = campaignByArticle.get(article.id) ?? null;

      items.push({
        content: {
          id: article.id,
          slug: article.slug,
          title: article.title,
          summary: article.summary,
          cover_url: article.cover_url,
          language: article.language,
          content_type: article.content_type,
          reading_minutes: article.reading_minutes,
          published_at: article.published_at,
          topic: articleTopic
            ? {
                id: articleTopic.id,
                name: articleTopic.name,
                slug: articleTopic.slug,
              }
            : null,
          tags: (tagLinks.get(article.id) ?? [])
            .map((link) => link.tag?.name)
            .filter((name): name is string => Boolean(name)),
        },
        content_type: article.content_type,
        reason_code: score.reason_codes[0] ?? ContentReasonCode.DISCOVERY,
        reason_codes: campaign
          ? dedupeCodes([
              ContentReasonCode.CAMPAIGN_RELEVANT,
              ...score.reason_codes,
            ])
          : score.reason_codes,
        actions: slots.map((slot) => ({
          slot_id: slot.slot_id,
          kind: slot.kind,
          title: slot.title,
          description: slot.description,
          target: slot.target,
          fallback_used: slot.fallback_used,
          fallback_reason: slot.fallback_reason,
        })),
        slots,
        product: productInfo,
        journey: journey
          ? { id: journey.id, name: journey.name, next_step_day: null }
          : null,
        campaign: campaign
          ? {
              campaign_id: campaign.campaign_id,
              slug: campaign.slug,
              placement: campaign.placement,
            }
          : null,
        metadata: {
          enabled: personalization,
          score: score.score,
          factors: score.components,
          matched_rule_ids:
            eligibilityByArticle.get(article.id)?.matched_rule_ids ?? [],
          candidate_position: (page - 1) * limit + position,
          diversity_group: {
            topic_id: articleTopic?.id ?? null,
            content_type: article.content_type,
          },
        },
      });
    }

    return {
      items,
      page,
      limit,
      has_more: diverse.length > page * limit,
      generated_at: now.toISOString(),
      candidate_count: langPool.length,
      excluded_count: excluded,
      blocked_count: langPool.length - pool.length,
      seen_held_back_count: heldBack,
      policy: {
        diversity_max_per_topic: policy.diversity_max_per_topic,
        diversity_max_per_content_type: policy.diversity_max_per_content_type,
        seen_cooldown_days: policy.seen_cooldown_days,
        per_article_daily_cap: settings.per_article_daily_cap,
        daily_impression_cap: settings.daily_impression_cap,
        max_active_slots: policy.max_active_slots,
      },
    };
  }

  /** The thresholds in force, for the empty-page case. */
  private async policySnapshot(settings: {
    per_article_daily_cap: number;
    daily_impression_cap: number;
  }): Promise<FeedPage['policy']> {
    const policy = await this.ranking.resolveWeights();
    return {
      diversity_max_per_topic: policy.diversity_max_per_topic,
      diversity_max_per_content_type: policy.diversity_max_per_content_type,
      seen_cooldown_days: policy.seen_cooldown_days,
      per_article_daily_cap: settings.per_article_daily_cap,
      daily_impression_cap: settings.daily_impression_cap,
      max_active_slots: policy.max_active_slots,
    };
  }

  /** Segments referenced by the candidate page, in one query. */
  private async loadSegments(
    pool: readonly ContentArticle[],
  ): Promise<Map<string, ContentSegment>> {
    const segmentIds = [
      ...new Set(
        pool
          .map((article) => article.segment_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (!segmentIds.length) return new Map();
    const rows = await this.segments.find({ where: { id: In(segmentIds) } });
    return new Map(rows.map((row) => [row.id, row]));
  }

  /**
   * The detail screen, in one response.
   *
   * The same eligibility check as the feed runs here, and a reader who is not
   * eligible gets `404` rather than `403`: telling them the article exists but is
   * not for them would leak the targeting itself (and, through a topic or a
   * medication in the exclusion, something about who else it targets).
   *
   * `why_this` carries reason codes and rule ids only — the factors the ranking
   * actually used — so the app can say why a card was shown without the backend
   * shipping a clinical explanation or any UI text.
   */
  /**
   * The one assembly a reader is allowed to see: no audience rules, no author row.
   *
   * Both omissions are the same rule stated twice — a reader's payload carries what is
   * needed to read the article, not how the system decided they may read it, and not who
   * else is in the accounts table.
   */
  private async readerAssembly(article: ContentArticle) {
    const assembled = await this.articlesService.assemble(article, {
      includeAudienceRules: false,
    });
    return { ...assembled, article: toReaderArticlePayload(assembled.article) };
  }

  async detailForUser(params: {
    user_id: string;
    role: string;
    article_id: string;
  }): Promise<{
    content: ReaderContentAssembly;
    why_this: {
      reason_codes: ContentReasonCode[];
      matched_rule_ids: string[];
      score: number;
      factors: Record<string, number>;
      personalization_enabled: boolean;
    };
    slots: ResolvedSlot[];
    products: Array<{ medication_id: string; eligible: boolean }>;
    allowed_interactions: ReturnType<ContentInteractionService['allowedFor']>;
    reader_state: { saved: boolean; less_liked: boolean; hidden: boolean };
  }> {
    const article = await this.articlesService.findOneOrFail(params.article_id);
    const isAdmin = params.role.toUpperCase() === 'ADMIN';
    const visible =
      isAdmin ||
      (article.status === ContentArticleStatus.PUBLISHED &&
        (!article.published_at || article.published_at <= new Date()));
    if (!visible) {
      throw new NotFoundException('ARTICLE_NOT_FOUND');
    }

    const [subject, rules, segment, settings, preferences, productRows] =
      await Promise.all([
        this.subjects.build(params.user_id),
        this.rules.find({
          where: { subject_type: 'CONTENT_ARTICLE', subject_id: article.id },
        }),
        article.segment_id
          ? this.segments.findOne({ where: { id: article.segment_id } })
          : Promise.resolve(null),
        this.preferences.settingsFor(params.user_id),
        this.preferences.list(params.user_id),
        this.products.find({
          where: { article_id: article.id, enabled: true },
        }),
      ]);

    const decision = this.eligibility.evaluate(
      { ...subject, content: { ...subject.content, article_id: article.id } },
      composeAudienceRules({ own: rules, segment, origin: 'ARTICLE' }),
    );
    if (!decision.eligible) throw new NotFoundException('ARTICLE_NOT_FOUND');

    const eligibilityMap =
      await this.productEligibility.eligibilityFor(productRows);
    const candidate: RankingCandidate = {
      article_id: article.id,
      content_type: article.content_type,
      behavior_contexts: article.behavior_context ?? [],
      in_season: inSeasonalWindow(article, new Date()),
      journey_ids: [],
      topic_ids: [],
      medication_ids: [],
      condition_ids: [],
      symptom_ids: [],
      treatment_stage_codes: [],
      health_goal_ids: [],
      has_eligible_product: productRows.some(
        (product) => eligibilityMap.get(product.id)?.eligible,
      ),
      language: article.language,
      published_at: article.published_at,
      editorial_boost: 0,
    };
    const { weights, recency_half_life_days } =
      await this.ranking.resolveWeights();
    const score = this.ranking.score(candidate, subject, weights, {
      recency_half_life_days,
      personalization_enabled: settings.personalization_enabled,
    });

    const saved = preferences.some(
      (row) => row.kind === 'SAVED' && row.target_id === article.id,
    );
    const lessLiked = preferences.some(
      (row) => row.kind === 'LESS_LIKE' && row.target_id === article.id,
    );
    const hidden = preferences.some(
      (row) => row.kind === 'HIDDEN' && row.target_id === article.id,
    );

    return {
      // The reader projection: everything needed to read the article, nothing that
      // reveals how the audience engine decided this reader may read it.
      content: await this.readerAssembly(article),
      why_this: {
        reason_codes: decision.reason_codes.length
          ? decision.reason_codes
          : score.reason_codes,
        matched_rule_ids: decision.matched_rule_ids,
        score: score.score,
        factors: score.components,
        personalization_enabled: settings.personalization_enabled,
      },
      slots: await this.slots.resolveForReader(article.id, {
        ...subject,
        content: { ...subject.content, article_id: article.id },
      }),
      products: productRows.map((product) => ({
        medication_id: product.medication_id,
        eligible: Boolean(eligibilityMap.get(product.id)?.eligible),
      })),
      allowed_interactions: this.interactions.allowedFor({
        saved,
        less_liked: lessLiked,
        helpful: preferences.some(
          (row) =>
            (row.kind === 'INTERESTED' || row.kind === 'LESS_LIKE') &&
            row.target_id === article.id &&
            row.reason_code === 'helpful',
        ),
      }),
      reader_state: { saved, less_liked: lessLiked, hidden },
    };
  }
}

/**
 * Index one row set by article id. The value type is preserved so a caller gets
 * its own entity array back rather than a structural subset it must re-narrow.
 */
/** Index audience rules by the subject that owns them. */
function bySubject(
  rows: ContentAudienceRule[],
): Map<string, ContentAudienceRule[]> {
  const map = new Map<string, ContentAudienceRule[]>();
  for (const row of rows) {
    const list = map.get(row.subject_id) ?? [];
    list.push(row);
    map.set(row.subject_id, list);
  }
  return map;
}

/**
 * The article's seasonal window, as the ranking sees it. Evergreen content (both
 * columns null) is always in season; a window is inclusive of its start and
 * exclusive of its end, so two campaigns back to back do not overlap on a day.
 */
function inSeasonalWindow(
  article: Pick<ContentArticle, 'seasonal_from' | 'seasonal_to'>,
  now: Date,
): boolean {
  if (!article.seasonal_from && !article.seasonal_to) return true;
  const from = article.seasonal_from
    ? new Date(article.seasonal_from).getTime()
    : -Infinity;
  const to = article.seasonal_to
    ? new Date(article.seasonal_to).getTime()
    : Infinity;
  const at = now.getTime();
  return at >= from && at < to;
}

function dedupeCodes(codes: ContentReasonCode[]): ContentReasonCode[] {
  return [...new Set(codes)];
}

function byArticle<T extends { article_id: string | null }>(
  rows: T[],
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    if (!row.article_id) continue;
    const list = map.get(row.article_id) ?? [];
    list.push(row);
    map.set(row.article_id, list);
  }
  return map;
}

function productsByArticle(
  rows: ContentProduct[],
): Map<string, ContentProduct[]> {
  const map = new Map<string, ContentProduct[]>();
  for (const row of rows) {
    const list = map.get(row.article_id) ?? [];
    list.push(row);
    map.set(row.article_id, list);
  }
  return map;
}
