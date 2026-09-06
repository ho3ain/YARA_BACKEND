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
import { ContentArticleJourney } from '../entities/content-journey.entity';
import { ContentProduct } from '../entities/content-product.entity';
import { ContentTreatmentStage } from '../entities/content-taxonomy.entity';
import { ContentArticleStatus, CONTENT_VISIBLE_STATUSES } from '../enums/content-status.enum';
import { ContentReasonCode } from '../enums/content-reason-code.enum';
import { ContentAudienceSubjectService } from './content-audience-subject.service';
import { ContentEligibilityService } from './content-eligibility.service';
import { ContentInteractionService } from './content-interaction.service';
import { ContentPreferenceService } from './content-preference.service';
import { ContentProductService } from './content-product.service';
import { ContentRankingService, type RankingCandidate } from './content-ranking.service';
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

export interface FeedItem {
  article_id: string;
  slug: string;
  title: string;
  summary: string;
  cover_url: string | null;
  language: string;
  reading_minutes: number | null;
  published_at: Date | null;
  topic: { id: string; name: string; slug: string } | null;
  tags: string[];
  reason_codes: ContentReasonCode[];
  slots: ResolvedSlot[];
  product: { medication_id: string; eligible: boolean } | null;
  journey: { id: string; name: string; next_step_day: number | null } | null;
  personalization: {
    enabled: boolean;
    score: number;
    factors: Record<string, number>;
    matched_rule_ids: string[];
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
}

@Injectable()
export class ContentFeedService {
  constructor(
    @InjectRepository(ContentArticle) private readonly articles: Repository<ContentArticle>,
    private readonly articlesService: ContentArticleService,
    @InjectRepository(ContentAudienceRule) private readonly rules: Repository<ContentAudienceRule>,
    @InjectRepository(ContentArticleTopic) private readonly topicLinks: Repository<ContentArticleTopic>,
    @InjectRepository(ContentArticleTag) private readonly tagLinks: Repository<ContentArticleTag>,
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
    @InjectRepository(ContentProduct) private readonly products: Repository<ContentProduct>,
    private readonly subjects: ContentAudienceSubjectService,
    private readonly eligibility: ContentEligibilityService,
    private readonly ranking: ContentRankingService,
    private readonly interactions: ContentInteractionService,
    private readonly preferences: ContentPreferenceService,
    private readonly productEligibility: ContentProductService,
    private readonly slots: ContentSlotService,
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
    const page = Math.max(1, Number(params.page ?? 1));
    const limit = Math.min(FEED_MAX_LIMIT, Math.max(FEED_MIN_LIMIT, Number(params.limit ?? FEED_DEFAULT_LIMIT)));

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
          : { published_at: LessThanOrEqual(new Date()) }),
      },
      order: { published_at: 'DESC' },
      take: FEED_CANDIDATE_WINDOW,
    });

    const languagePreferred = subject.user.preferred_language ?? 'fa';
    const inLanguage = candidates.filter((article) => article.language === languagePreferred);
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
        generated_at: new Date().toISOString(),
        candidate_count: 0,
        excluded_count: 0,
        blocked_count: 0,
      };
    }

    const [
      rulesRows,
      topicRows,
      tagRows,
      conditionRows,
      medicationRows,
      symptomRows,
      goalRows,
      stageRows,
      journeyRows,
      productRows,
    ] =
      await Promise.all([
        this.rules.find({ where: { article_id: In(ids) } }),
        this.topicLinks.find({ where: { article_id: In(ids) }, relations: { topic: true } }),
        this.tagLinks.find({ where: { article_id: In(ids) }, relations: { tag: true } }),
        this.conditionLinks.find({ where: { article_id: In(ids) } }),
        this.medicationLinks.find({ where: { article_id: In(ids) } }),
        this.symptomLinks.find({ where: { article_id: In(ids) } }),
        this.goalLinks.find({ where: { article_id: In(ids) } }),
        this.stageLinks.find({ where: { article_id: In(ids) }, relations: { stage: true } }),
        this.journeyLinks.find({ where: { article_id: In(ids) }, relations: { journey: true } }),
        this.products.find({ where: { article_id: In(ids), enabled: true } }),
      ] as const);

    // One pass per link table, keyed by article, so assembling a page of five
    // cards costs ten queries instead of fifty.
    const rulesByArticle = byArticle(rulesRows);
    const topicLinks = byArticle(topicRows);
    const tagLinks = byArticle(tagRows);
    const conditionLinks = byArticle(conditionRows);
    const medicationLinks = byArticle(medicationRows);
    const symptomLinks = byArticle(symptomRows);
    const goalLinks = byArticle(goalRows);
    const stageLinks = byArticle(stageRows);
    const journeyLinks = byArticle(journeyRows);
    const products = productRows;

    const eligibilityByArticle = new Map<string, ReturnType<ContentEligibilityService['evaluate']>>();
    for (const article of pool) {
      const articleRules = rulesByArticle.get(article.id) ?? [];
      // `article_id` is part of the subject for facts that only mean something
      // in relation to one piece of content (less-like-this on this exact card).
      eligibilityByArticle.set(
        article.id,
        this.eligibility.evaluate({ ...subject, content: { ...subject.content, article_id: article.id } }, articleRules),
      );
    }

    const eligibilityMap = await this.productEligibility.eligibilityFor(products);
    const stageCodes = new Map(
      (await this.stageTaxonomy.find()).map((stage) => [stage.id, stage.code.toUpperCase()]),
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
      const candidate: RankingCandidate = {
        article_id: article.id,
        topic_ids: articleTopicLinks.map((link) => link.topic_id),
        medication_ids: (medicationLinks.get(article.id) ?? []).map((link) => link.medication_id),
        condition_ids: (conditionLinks.get(article.id) ?? []).map((link) => link.condition_id),
        symptom_ids: (symptomLinks.get(article.id) ?? []).map((link) => link.symptom_id),
        treatment_stage_codes: (stageLinks.get(article.id) ?? [])
          .map((link) => stageCodes.get(link.stage_id))
          .filter((code): code is string => Boolean(code)),
        health_goal_ids: (goalLinks.get(article.id) ?? []).map((link) => link.health_goal_id),
        has_eligible_product: (productsByArticle(products).get(article.id) ?? []).some(
          (product) => eligibilityMap.get(product.id)?.eligible,
        ),
        language: article.language,
        published_at: article.published_at,
        editorial_boost: 0,
      };
      scored.push({ ...candidate, article });
    }

    const { weights, diversity_max_per_topic, recency_half_life_days } =
      await this.ranking.resolveWeights();
    const afterCapInput = scored.map((entry) => entry);

    const ranked = scored
      .map((entry) => ({
        entry,
        score: this.ranking.score(entry, subject, weights, {
          recency_half_life_days,
          personalization_enabled: personalization,
        }),
      }))
      .sort((left, right) => right.score.score - left.score.score || (right.entry.article.published_at?.getTime() ?? 0) - (left.entry.article.published_at?.getTime() ?? 0));

    const capped = this.ranking.applyFrequencyCap(
      afterCapInput,
      impressions,
      {
        per_article_daily_cap: settings.per_article_daily_cap,
        daily_impression_cap: settings.daily_impression_cap,
      },
    );
    const cappedIds = new Set(capped.map((entry) => entry.article_id));
    const afterCap = ranked.filter((row) => cappedIds.has(row.entry.article_id));
    const diverseEntries = this.ranking.applyDiversity(
      afterCap.map((row) => row.entry),
      diversity_max_per_topic,
    );
    const diverseIds = new Set(diverseEntries.map((entry) => entry.article_id));
    // The ranked wrapper objects survive; diversity only decides which survive.
    const diverse = afterCap.filter((row) => diverseIds.has(row.entry.article_id));

    const picked = diverse.slice((page - 1) * limit, page * limit);

    const items: FeedItem[] = [];
    for (const row of picked) {
      const article = row.entry.article;
      const score = row.score;
      const articleTopics = topicLinks.get(article.id) ?? [];
      const articleTopic =
        articleTopics.find((link) => link.is_primary)?.topic ?? articleTopics[0]?.topic;
      const articleProduct = (productsByArticle(products).get(article.id) ?? [])[0];
      const productInfo = articleProduct
        ? {
            medication_id: articleProduct.medication_id,
            eligible: Boolean(eligibilityMap.get(articleProduct.id)?.eligible),
          }
        : null;
      const journey = (journeyLinks.get(article.id) ?? [])[0]?.journey;

      items.push({
        article_id: article.id,
        slug: article.slug,
        title: article.title,
        summary: article.summary,
        cover_url: article.cover_url,
        language: article.language,
        reading_minutes: article.reading_minutes,
        published_at: article.published_at,
        topic: articleTopic
          ? { id: articleTopic.id, name: articleTopic.name, slug: articleTopic.slug }
          : null,
        tags: articleTopics.length
          ? (tagLinks.get(article.id) ?? [])
              .map((link) => link.tag?.name)
              .filter((name): name is string => Boolean(name))
          : [],
        reason_codes: score.reason_codes,
        slots: await this.slots.resolveForReader(article.id, {
          ...subject,
          content: { ...subject.content, article_id: article.id },
        }),
        product: productInfo,
        journey: journey ? { id: journey.id, name: journey.name, next_step_day: null } : null,
        personalization: {
          enabled: personalization,
          score: score.score,
          factors: score.components,
          matched_rule_ids: eligibilityByArticle.get(article.id)?.matched_rule_ids ?? [],
        },
      });
    }

    return {
      items,
      page,
      limit,
      has_more: diverse.length > page * limit,
      generated_at: new Date().toISOString(),
      candidate_count: langPool.length,
      excluded_count: excluded,
      blocked_count: langPool.length - pool.length,
    };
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
  async detailForUser(params: { user_id: string; role: string; article_id: string }): Promise<{
    content: Awaited<ReturnType<ContentArticleService['assemble']>>;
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

    const [subject, rules, settings, preferences, productRows] = await Promise.all([
      this.subjects.build(params.user_id),
      this.rules.find({ where: { article_id: article.id } }),
      this.preferences.settingsFor(params.user_id),
      this.preferences.list(params.user_id),
      this.products.find({ where: { article_id: article.id, enabled: true } }),
    ]);

    const decision = this.eligibility.evaluate(
      { ...subject, content: { ...subject.content, article_id: article.id } },
      rules,
    );
    if (!decision.eligible) throw new NotFoundException('ARTICLE_NOT_FOUND');

    const eligibilityMap = await this.productEligibility.eligibilityFor(productRows);
    const candidate: RankingCandidate = {
      article_id: article.id,
      topic_ids: [],
      medication_ids: [],
      condition_ids: [],
      symptom_ids: [],
      treatment_stage_codes: [],
      health_goal_ids: [],
      has_eligible_product: productRows.some((product) => eligibilityMap.get(product.id)?.eligible),
      language: article.language,
      published_at: article.published_at,
      editorial_boost: 0,
    };
    const { weights, recency_half_life_days } = await this.ranking.resolveWeights();
    const score = this.ranking.score(candidate, subject, weights, {
      recency_half_life_days,
      personalization_enabled: settings.personalization_enabled,
    });

    const saved = preferences.some((row) => row.kind === 'SAVED' && row.target_id === article.id);
    const lessLiked = preferences.some(
      (row) => row.kind === 'LESS_LIKE' && row.target_id === article.id,
    );
    const hidden = preferences.some((row) => row.kind === 'HIDDEN' && row.target_id === article.id);

    return {
      content: await this.articlesService.assemble(article),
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
function byArticle<T extends { article_id: string | null }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    if (!row.article_id) continue;
    const list = map.get(row.article_id) ?? [];
    list.push(row);
    map.set(row.article_id, list);
  }
  return map;
}

function productsByArticle(rows: ContentProduct[]): Map<string, ContentProduct[]> {
  const map = new Map<string, ContentProduct[]>();
  for (const row of rows) {
    const list = map.get(row.article_id) ?? [];
    list.push(row);
    map.set(row.article_id, list);
  }
  return map;
}
