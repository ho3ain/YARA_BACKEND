import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { FindOptionsWhere, ILike, In, Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { MedicalCondition } from '../../../entities/medication/medical-condition.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import { Symptom } from '../../../entities/symptom/symptom.entity';
import {
  ContentArticle,
  ContentArticleSource,
} from '../entities/content-article.entity';
import {
  ContentArticleCondition,
  ContentArticleMedication,
  ContentArticleSymptom,
  ContentArticleTag,
  ContentArticleHealthGoal,
  ContentArticleTopic,
  ContentArticleTreatmentStage,
} from '../entities/content-article-link.entity';
import { ContentArticleJourney } from '../entities/content-journey.entity';
import {
  ContentHealthGoal,
  ContentTag,
  ContentTopic,
  ContentTreatmentStage,
} from '../entities/content-taxonomy.entity';
import { ContentAudienceRule } from '../entities/content-audience-rule.entity';
import { ContentActionSlot } from '../entities/content-action.entity';
import { ContentActionKind } from '../enums/content-slot.enum';
import { ContentProduct } from '../entities/content-product.entity';
import type {
  ContentArticleType,
  ContentBehaviorContext,
  ContentSourceKind,
} from '../enums/content-status.enum';
import {
  canTransitionArticleStatus,
  CONTENT_ARTICLE_STATUSES,
  CONTENT_LOCKED_FOR_EDIT_STATUSES,
  ContentArticleStatus,
} from '../enums/content-status.enum';
import { AuditService } from '../../audit/services/audit.service';
import {
  ContentQualityGateService,
  type QualityGateResult,
} from './content-quality-gate.service';
import { ContentProductService } from './content-product.service';
import { ContentSlotService } from './content-slot.service';
import { ContentEligibilityService } from './content-eligibility.service';
import { ContentAudienceSubjectService } from './content-audience-subject.service';
import { ContentAudienceEstimateService } from './content-audience-estimate.service';
import { ContentAudienceRuleService } from './content-audience-rule.service';
import { ContentRankingService } from './content-ranking.service';

/**
 * The editorial side of the content platform.
 *
 * Three properties distinguish it from a CRUD wrapper:
 *
 *  - **Status changes are transitions, not assignments.** Every move goes through
 *    `CONTENT_ARTICLE_TRANSITIONS`, so an article cannot jump from `DRAFT` to
 *    `PUBLISHED` without review, and `ARCHIVED` content cannot be quietly revived.
 *  - **Publishing runs the quality gate.** Required fields, a real source, a
 *    safety review when the article touches medication, a mandatory product slot
 *    that resolves to an in-stock medication, and — as warnings only — the
 *    recommended fields and an audience that would reach nobody.
 *  - **Everything the admin does is in the audit trail** with the ids that explain
 *    it, and no reader data: the payload records what changed about the *content*.
 *
 * Linked collections are replaced wholesale inside one call, keyed by ids that
 * must resolve in the table that owns the concept (a medication id has to be in
 * `medication.medications`). That single rule is what keeps targeting, safety and
 * ranking honest across the platform.
 */
export interface ArticleLinkIds {
  /** Which of `topic_ids` is the main topic; defaults to the first one. */
  main_topic_id?: string | null;
  topic_ids?: string[];
  tag_ids?: string[];
  condition_ids?: string[];
  medication_ids?: string[];
  symptom_ids?: string[];
  health_goal_ids?: string[];
  treatment_stage_ids?: string[];
  journey_ids?: string[];
}

export interface ArticleUpdateInput {
  title?: string;
  summary?: string;
  body?: string;
  slug?: string;
  cover_url?: string | null;
  reading_minutes?: number | null;
  language?: string;
  content_type?: ContentArticleType;
  behavior_context?: ContentBehaviorContext[];
  seasonal_from?: string | null;
  seasonal_to?: string | null;
  segment_id?: string | null;
  main_topic_id?: string | null;
  author_user_id?: string | null;
  links?: ArticleLinkIds;
  sources?: Array<{
    kind?: ContentSourceKind;
    title: string;
    url?: string | null;
    publisher?: string | null;
    published_on?: string | null;
  }>;
}

/**
 * A link row whose target row was deleted under it (nullable join) is not
 * something to render; dropping those rows here keeps the response type honest
 * instead of pushing a null check onto every consumer.
 */
function defined<T>(rows: Array<T | null | undefined>): T[] {
  return rows.filter((row): row is T => Boolean(row));
}

@Injectable()
export class ContentArticleService {
  constructor(
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    @InjectRepository(ContentArticleSource)
    private readonly sources: Repository<ContentArticleSource>,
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
    @InjectRepository(ContentArticleJourney)
    private readonly journeyLinks: Repository<ContentArticleJourney>,
    @InjectRepository(ContentTopic)
    private readonly topics: Repository<ContentTopic>,
    @InjectRepository(ContentTag) private readonly tags: Repository<ContentTag>,
    @InjectRepository(ContentHealthGoal)
    private readonly goals: Repository<ContentHealthGoal>,
    @InjectRepository(ContentTreatmentStage)
    private readonly stages: Repository<ContentTreatmentStage>,
    @InjectRepository(Medication)
    private readonly medications: Repository<Medication>,
    @InjectRepository(MedicalCondition)
    private readonly conditions: Repository<MedicalCondition>,
    @InjectRepository(Symptom) private readonly symptoms: Repository<Symptom>,
    @InjectRepository(ContentAudienceRule)
    private readonly audienceRules: Repository<ContentAudienceRule>,
    @InjectRepository(ContentActionSlot)
    private readonly slots: Repository<ContentActionSlot>,
    @InjectRepository(ContentProduct)
    private readonly products: Repository<ContentProduct>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly gate: ContentQualityGateService,
    private readonly productEligibility: ContentProductService,
    private readonly slotService: ContentSlotService,
    private readonly eligibility: ContentEligibilityService,
    private readonly subjects: ContentAudienceSubjectService,
    private readonly audienceEstimates: ContentAudienceEstimateService,
    private readonly audience: ContentAudienceRuleService,
    private readonly ranking: ContentRankingService,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async create(params: {
    title: string;
    summary: string;
    body: string;
    slug: string;
    language: string;
    author_user_id: string;
    main_topic_id?: string | null;
    cover_url?: string | null;
    reading_minutes?: number | null;
    content_type?: ContentArticleType;
    behavior_context?: ContentBehaviorContext[];
    seasonal_from?: string | null;
    seasonal_to?: string | null;
    segment_id?: string | null;
    links?: ArticleLinkIds;
    sources?: ArticleUpdateInput['sources'];
    actor_user_id: string;
  }): Promise<ContentArticle> {
    const slug = params.slug.trim().toLowerCase();
    if (slug) {
      const clash = await this.articles.count({ where: { slug } });
      if (clash)
        throw new ConflictException({
          error_code: 'SLUG_TAKEN',
          message: slug,
        });
    }
    await this.assertAuthor(params.author_user_id);
    await this.assertLinksExist(params.links ?? {});

    const article = await this.articles.save(
      this.articles.create({
        title: params.title.trim(),
        summary: params.summary.trim(),
        body: params.body,
        slug,
        language: params.language,
        author_user_id: params.author_user_id,
        main_topic_id: params.main_topic_id ?? null,
        cover_url: params.cover_url ?? null,
        reading_minutes: params.reading_minutes ?? null,
        content_type: params.content_type ?? 'GUIDE',
        behavior_context: params.behavior_context?.length
          ? params.behavior_context
          : null,
        seasonal_from: params.seasonal_from
          ? new Date(params.seasonal_from)
          : null,
        seasonal_to: params.seasonal_to ? new Date(params.seasonal_to) : null,
        segment_id: params.segment_id ?? null,
        status: ContentArticleStatus.DRAFT,
        revision: 1,
      }),
    );

    await this.replaceLinks(article.id, {
      ...(params.links ?? {}),
      main_topic_id:
        params.main_topic_id ?? params.links?.main_topic_id ?? null,
    });
    if (params.sources) await this.replaceSources(article.id, params.sources);

    await this.audit.log({
      entityType: 'content.article',
      entityId: article.id,
      action: 'create',
      userId: params.actor_user_id,
      payload: {
        slug: article.slug,
        language: article.language,
        status: article.status,
      },
    });

    return article;
  }

  async update(
    articleId: string,
    patch: ArticleUpdateInput,
    actorUserId: string,
  ): Promise<ContentArticle> {
    const article = await this.findOneOrFail(articleId);

    const editingContent =
      patch.title !== undefined ||
      patch.summary !== undefined ||
      patch.body !== undefined ||
      patch.links !== undefined ||
      patch.sources !== undefined;

    if (
      editingContent &&
      CONTENT_LOCKED_FOR_EDIT_STATUSES.includes(article.status)
    ) {
      throw new ConflictException({
        error_code: 'ARTICLE_LOCKED_FOR_EDIT',
        message:
          `a ${article.status.toLowerCase()} article is what readers are being shown right now; ` +
          'move it back to DRAFT (or archive it) before changing its text',
      });
    }

    if (patch.slug && patch.slug.trim().toLowerCase() !== article.slug) {
      const clash = await this.articles.count({
        where: { slug: patch.slug.trim().toLowerCase() },
      });
      if (clash) {
        throw new ConflictException({
          error_code: 'SLUG_TAKEN',
          message: 'another article already uses that slug',
        });
      }
    }

    await this.assertLinksExist(patch.links ?? {});
    if (patch.author_user_id) await this.assertAuthor(patch.author_user_id);

    const changed = Object.entries(patch).some(([key, value]) => {
      if (['links', 'sources'].includes(key)) return Boolean(value);
      return (
        value !== undefined &&
        (article as unknown as Record<string, unknown>)[key] !== value
      );
    });

    const merged = this.articles.merge(article, {
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.summary !== undefined ? { summary: patch.summary.trim() } : {}),
      ...(patch.body !== undefined ? { body: patch.body } : {}),
      ...(patch.slug !== undefined
        ? { slug: patch.slug.trim().toLowerCase() }
        : {}),
      ...(patch.language !== undefined ? { language: patch.language } : {}),
      ...(patch.cover_url !== undefined ? { cover_url: patch.cover_url } : {}),
      ...(patch.reading_minutes !== undefined
        ? { reading_minutes: patch.reading_minutes }
        : {}),
      ...(patch.content_type !== undefined
        ? { content_type: patch.content_type }
        : {}),
      ...(patch.behavior_context !== undefined
        ? {
            behavior_context: patch.behavior_context?.length
              ? patch.behavior_context
              : null,
          }
        : {}),
      ...(patch.seasonal_from !== undefined
        ? {
            seasonal_from: patch.seasonal_from
              ? new Date(patch.seasonal_from)
              : null,
          }
        : {}),
      ...(patch.seasonal_to !== undefined
        ? {
            seasonal_to: patch.seasonal_to ? new Date(patch.seasonal_to) : null,
          }
        : {}),
      ...(patch.segment_id !== undefined
        ? { segment_id: patch.segment_id }
        : {}),
      ...(patch.main_topic_id !== undefined
        ? { main_topic_id: patch.main_topic_id }
        : {}),
      ...(patch.author_user_id !== undefined
        ? { author_user_id: patch.author_user_id }
        : {}),
      revision: article.revision + (changed ? 1 : 0),
    });

    const saved = await this.articles.save(merged);
    if (patch.links) await this.replaceLinks(saved.id, patch.links);
    if (patch.sources) await this.replaceSources(saved.id, patch.sources);

    await this.audit.log({
      entityType: 'content.article',
      entityId: saved.id,
      action: 'update',
      userId: actorUserId,
      payload: {
        revision: saved.revision,
        fields: Object.keys(patch).filter(
          (key) =>
            (patch as unknown as Record<string, unknown>)[key] !== undefined,
        ),
      },
    });

    return saved;
  }

  /**
   * The single door every status change goes through.
   *
   * `PUBLISHED` additionally requires the quality gate to pass, and the gate's
   * warnings are returned with the result so the editor sees what the app decided
   * rather than getting a bare 200.
   */
  /**
   * OPS-090 — the article's OWN audit trail, read from the EXISTING
   * AuditService rows (audit.medical_audit_log). No new entity, no parallel
   * audit store, no panel-side audit writes. Admin-only by the controller
   * guard; strictly scoped to entity_type='content.article' AND this id, so
   * unrelated audit records can never leak into a response.
   */
  async auditTrail(articleId: string): Promise<
    Array<{
      id: string;
      action: string;
      performed_by: string;
      result: string | null;
      correlation_id: string | null;
      payload: Record<string, unknown> | null;
      created_at: Date;
    }>
  > {
    await this.findOneOrFail(articleId);
    const rows = await this.dataSource.query<
      Array<{
        id: string;
        action: string;
        performed_by: string;
        result: string | null;
        correlation_id: string | null;
        payload: Record<string, unknown> | null;
        created_at: Date;
      }>
    >(
      `SELECT id, action, performed_by, result, correlation_id, payload, created_at
         FROM audit.medical_audit_log
        WHERE entity_type = 'content.article' AND entity_id = $1
        ORDER BY created_at DESC
        LIMIT 100`,
      [articleId],
    );
    return rows;
  }

  async changeStatus(params: {
    article_id: string;
    to: ContentArticleStatus;
    note?: string | null;
    actor_user_id: string;
    safety_review?: boolean;
  }): Promise<{ article: ContentArticle; quality: QualityGateResult }> {
    const article = await this.findOneOrFail(params.article_id);
    const from = article.status;

    if (!CONTENT_ARTICLE_STATUSES.includes(params.to)) {
      throw new BadRequestException({
        error_code: 'STATUS_UNKNOWN',
        message: `status must be one of ${CONTENT_ARTICLE_STATUSES.join(', ')}`,
      });
    }
    if (from !== params.to && !canTransitionArticleStatus(from, params.to)) {
      throw new ConflictException({
        error_code: 'STATUS_TRANSITION_NOT_ALLOWED',
        message: `${from} → ${params.to} is not a permitted move for content in this state`,
      });
    }

    if (params.to === ContentArticleStatus.PUBLISHED) {
      if (params.safety_review) {
        article.safety_reviewed_at = new Date();
        // Stamped together with the review, never on its own: a `reviewed_by` without
        // a `reviewed_at` would claim a decision that was not recorded, and the gate
        // reads the timestamp.
        article.safety_reviewed_by = params.actor_user_id;
      }
    }

    let quality: QualityGateResult = {
      can_publish: true,
      blocking: [],
      warnings: [],
      score: 100,
      required_total: 0,
      required_passed: 0,
      recommended_total: 0,
      recommended_passed: 0,
      checks: [],
    };

    if (params.to === ContentArticleStatus.PUBLISHED) {
      quality = await this.evaluateGate(article);
      if (!quality.can_publish) {
        throw new ConflictException({
          error_code: 'QUALITY_GATE_FAILED',
          message: 'this article cannot be published yet',
          details: quality.blocking,
        });
      }
      article.published_at = article.published_at ?? new Date();
      article.scheduled_at = null;
    }

    if (params.to === ContentArticleStatus.ARCHIVED) {
      article.archived_at = new Date();
    }
    if (
      from === ContentArticleStatus.ARCHIVED &&
      params.to === ContentArticleStatus.DRAFT
    ) {
      article.archived_at = null;
      article.published_at = null;
    }

    article.status = params.to;
    article.status_note = params.note?.trim() || article.status_note;
    article.revision += 1;

    // Publishing moves the row and writes the audit entry, and the two must not
    // be separable: an article that went live with no audit row, or an audit row
    // about an article that never moved, are both unrecoverable states.
    const saved = await this.dataSource.transaction(async (manager) => {
      const persisted = await manager
        .getRepository(ContentArticle)
        .save(article);

      await this.audit.log({
        entityType: 'content.article',
        entityId: persisted.id,
        action: `status:${params.to.toLowerCase()}`,
        userId: params.actor_user_id,
        payload: {
          from,
          to: params.to,
          revision: persisted.revision,
          // The gate outcome is recorded because "why was this published with a
          // warning" is a question someone will ask later.
          ...(params.to === ContentArticleStatus.PUBLISHED
            ? { warnings: quality.warnings, quality_score: quality.score }
            : {}),
        },
      });
      return persisted;
    });

    return { article: saved, quality };
  }

  async schedule(params: {
    article_id: string;
    scheduled_at: string;
    actor_user_id: string;
    safety_review?: boolean;
  }): Promise<ContentArticle> {
    const article = await this.findOneOrFail(params.article_id);
    const when = new Date(params.scheduled_at);
    if (Number.isNaN(when.getTime())) {
      throw new BadRequestException({
        error_code: 'SCHEDULE_TIME_INVALID',
        message: 'scheduled_at must be an ISO timestamp',
      });
    }
    if (when.getTime() <= Date.now()) {
      throw new BadRequestException({
        error_code: 'SCHEDULE_TIME_IN_PAST',
        message:
          'a schedule in the past would publish on the next sweep, which is not scheduling',
      });
    }
    if (
      article.status !== ContentArticleStatus.APPROVED &&
      article.status !== ContentArticleStatus.SCHEDULED
    ) {
      throw new ConflictException({
        error_code: 'SCHEDULE_REQUIRES_APPROVAL',
        message: `content must be APPROVED before it can be scheduled (currently ${article.status})`,
      });
    }

    if (params.safety_review) {
      // Stamped before the gate runs, exactly as the publish door does it: a review
      // recorded at scheduling time is the reviewer signing off on the queue, and the
      // sweep will publish on this record.
      article.safety_reviewed_at = new Date();
      article.safety_reviewed_by = params.actor_user_id;
    }

    const gate = await this.evaluateGate(article);
    if (!gate.can_publish) {
      throw new ConflictException({
        error_code: 'QUALITY_GATE_FAILED',
        message: 'this article cannot be published yet',
        details: gate.blocking,
      });
    }

    article.scheduled_at = when;
    article.scheduled_by_user_id = params.actor_user_id;
    article.status = ContentArticleStatus.SCHEDULED;
    article.status_note = null;
    article.revision += 1;
    const saved = await this.articles.save(article);

    await this.audit.log({
      entityType: 'content.article',
      entityId: saved.id,
      action: 'schedule',
      userId: params.actor_user_id,
      payload: { scheduled_at: when.toISOString() },
    });
    return saved;
  }

  /** The admin list: filtered, sorted, page-based, and never leaking reader data. */
  async list(params: {
    status?: ContentArticleStatus;
    topic_id?: string;
    language?: string;
    search?: string;
    sort?: 'published_at' | 'updated_at' | 'title';
    order?: 'ASC' | 'DESC';
    page?: number;
    limit?: number;
  }): Promise<{
    items: ContentArticle[];
    page: number;
    limit: number;
    total: number;
  }> {
    const page = Math.max(1, Number(params.page ?? 1));
    const limit = Math.min(50, Math.max(1, Number(params.limit ?? 20)));
    const where: FindOptionsWhere<ContentArticle> = {};
    if (params.status) where.status = params.status;
    if (params.language) where.language = params.language;
    if (params.search) where.title = ILike(`%${params.search}%`);

    const [items, total] = await this.articles.findAndCount({
      where,
      order: { [params.sort ?? 'updated_at']: params.order ?? 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
      relations: { main_topic: true },
    });

    return { items, page, limit, total };
  }

  async findOneOrFail(id: string): Promise<ContentArticle> {
    // `author` is loaded here because both surfaces show byline and reviewer
    // information; assembling it later per screen is how a CMS ends up with an
    // N+1 on every list.
    const article = await this.articles.findOne({
      where: { id },
      relations: { author: true, main_topic: true },
    });
    if (!article) throw new NotFoundException('ARTICLE_NOT_FOUND');
    return article;
  }

  findBySlug(slug: string): Promise<ContentArticle | null> {
    return this.articles.findOne({ where: { slug } });
  }

  /** Full assembled article for the admin panel and the app detail screen. */
  async assemble(
    article: ContentArticle,
    options: { includeAudienceRules?: boolean } = {
      includeAudienceRules: true,
    },
  ): Promise<{
    article: ContentArticle;
    topics: ContentTopic[];
    tags: ContentTag[];
    health_context: {
      conditions: MedicalCondition[];
      medications: Medication[];
      symptoms: Symptom[];
    };
    health_goals: ContentHealthGoal[];
    treatment_stages: ContentTreatmentStage[];
    sources: ContentArticleSource[];
    journeys: { id: string; slug: string; name: string }[];
    /**
     * Editorial targeting, and only ever for the admin surface. The reader
     * projection drops it: `effect`, `priority` and the exclusion `reason` say how
     * the system decided who may read this, which is exactly what the feed contract
     * forbids sending to a device.
     */
    audience_rules?: Array<{
      id: string;
      name: string;
      effect: string;
      enabled: boolean;
      priority: number;
      reason: string | null;
    }>;
  }> {
    const [
      topicLinks,
      tagLinks,
      conditionLinks,
      medicationLinks,
      symptomLinks,
      goalLinks,
      stageLinks,
      journeyLinks,
      sources,
      rules,
    ] = await Promise.all([
      this.topicLinks.find({
        where: { article_id: article.id },
        relations: { topic: true },
      }),
      this.tagLinks.find({
        where: { article_id: article.id },
        relations: { tag: true },
      }),
      this.conditionLinks.find({
        where: { article_id: article.id },
        relations: { condition: true },
      }),
      this.medicationLinks.find({
        where: { article_id: article.id },
        relations: { medication: true },
      }),
      this.symptomLinks.find({
        where: { article_id: article.id },
        relations: { symptom: true },
      }),
      this.goalLinks.find({
        where: { article_id: article.id },
        relations: { health_goal: true },
      }),
      this.stageLinks.find({
        where: { article_id: article.id },
        relations: { stage: true },
      }),
      this.journeyLinks.find({
        where: { article_id: article.id },
        relations: { journey: true },
      }),
      this.sources.find({ where: { article_id: article.id } }),
      this.audienceRules.find({
        where: { subject_type: 'CONTENT_ARTICLE', subject_id: article.id },
        order: { priority: 'ASC' },
      }),
    ]);

    return {
      article,
      topics: defined(topicLinks.map((link) => link.topic)),
      tags: defined(tagLinks.map((link) => link.tag)),
      health_context: {
        conditions: defined(conditionLinks.map((link) => link.condition)),
        medications: defined(medicationLinks.map((link) => link.medication)),
        symptoms: defined(symptomLinks.map((link) => link.symptom)),
      },
      health_goals: defined(goalLinks.map((link) => link.health_goal)),
      treatment_stages: defined(stageLinks.map((link) => link.stage)),
      sources,
      journeys: defined(journeyLinks.map((link) => link.journey)).map(
        (journey) => ({
          id: journey.id,
          slug: journey.slug,
          name: journey.name,
        }),
      ),
      ...(options.includeAudienceRules
        ? {
            audience_rules: rules.map((rule) => ({
              id: rule.id,
              name: rule.name,
              effect: rule.effect,
              enabled: rule.enabled,
              priority: rule.priority,
              reason: rule.reason,
            })),
          }
        : {}),
    };
  }

  /**
   * "Preview as this reader", without publishing anything.
   *
   * The eligibility answer comes from the *reader's* real rows (their medications,
   * conditions, adherence, caregiver status) evaluated against the article's own
   * rules — which is the only version of a preview worth having. What comes back
   * is the verdict and the rule names, never the reader's clinical values: an
   * editor needs to know "the exclusion on drug X applies to this account", not to
   * re-read somebody's chart through a CMS.
   */
  async previewForUser(
    articleId: string,
    userId: string,
  ): Promise<{
    eligible: boolean;
    matched_rule_ids: string[];
    excluded_by: Array<{ rule_id: string; reason: string | null }>;
    reason_codes: string[];
    quality: QualityGateResult;
    evaluated_at: string;
  }> {
    const article = await this.findOneOrFail(articleId);
    // Same composed audience the feed uses (own rules plus inherited segment),
    // so a preview cannot answer a different question from the feed.
    const [rules, subject] = await Promise.all([
      this.audience.effectiveForArticle(article),
      this.subjects.build(userId),
    ]);

    const decision = this.eligibility.evaluate(subject, rules);
    const quality = await this.evaluateGate(article);

    return {
      eligible: decision.eligible,
      matched_rule_ids: decision.matched_rule_ids,
      excluded_by: decision.excluded_by,
      reason_codes: decision.reason_codes,
      quality,
      evaluated_at: new Date().toISOString(),
    };
  }

  /** The gate, with everything it needs loaded: links, sources, slots, stock. */
  async evaluateGate(article: ContentArticle): Promise<QualityGateResult> {
    const [
      topicLinks,
      conditionLinks,
      medicationLinks,
      symptomLinks,
      goalLinks,
      stageLinks,
      journeyLinks,
      sources,
      slotRows,
      products,
    ] = await Promise.all([
      this.topicLinks.find({ where: { article_id: article.id } }),
      this.conditionLinks.find({ where: { article_id: article.id } }),
      this.medicationLinks.find({ where: { article_id: article.id } }),
      this.symptomLinks.find({ where: { article_id: article.id } }),
      this.goalLinks.find({ where: { article_id: article.id } }),
      this.stageLinks.find({ where: { article_id: article.id } }),
      this.journeyLinks.find({ where: { article_id: article.id } }),
      this.sources.find({ where: { article_id: article.id } }),
      this.slots.find({
        where: { article_id: article.id },
        relations: { action: true },
      }),
      this.products.find({ where: { article_id: article.id } }),
    ]);

    const audienceRules = await this.audienceRules.find({
      where: {
        subject_type: 'CONTENT_ARTICLE',
        subject_id: article.id,
        enabled: true,
      },
    });
    let audience: { estimated_count: number } | null = null;
    if (audienceRules.length) {
      const estimates = await Promise.all(
        audienceRules.map((rule) =>
          this.audienceEstimates.estimateForRuleRow(rule).catch(() => null),
        ),
      );
      const usable = estimates.filter(Boolean) as Array<{
        estimated_count: number;
      }>;
      if (usable.length) {
        audience = {
          estimated_count: Math.max(
            ...usable.map((entry) => entry.estimated_count),
          ),
        };
      }
    }

    const eligibleIds =
      await this.productEligibility.eligibleProductIds(products);

    return this.gate.evaluate({
      article,
      links: {
        topic_ids: topicLinks.map((link) => link.topic_id),
        tag_ids: [],
        condition_ids: conditionLinks.map((link) => link.condition_id),
        medication_ids: medicationLinks.map((link) => link.medication_id),
        symptom_ids: symptomLinks.map((link) => link.symptom_id),
        health_goal_ids: goalLinks.map((link) => link.health_goal_id),
        treatment_stage_ids: stageLinks.map((link) => link.stage_id),
        journey_ids: journeyLinks.map((link) => link.journey_id),
      },
      sources,
      slots: slotRows.map((slot) => ({
        id: slot.id,
        enabled: slot.enabled,
        required: slot.required,
        action_kind: slot.action?.kind ?? ContentActionKind.ACTION,
        fallback_action_id: slot.fallback_action_id,
      })),
      products,
      audience,
      eligible_product_ids: eligibleIds,
      // The ceiling is configuration, read here rather than baked into the gate,
      // so raising the number of placements is an admin decision with an audit
      // trail and not a code change.
      max_active_slots: (await this.ranking.resolveWeights()).max_active_slots,
    });
  }

  /** Slot list for the admin panel, with the article's own placements. */
  async slotsFor(articleId: string) {
    return this.slotService.listForArticle(articleId);
  }

  private async assertLinksExist(links: ArticleLinkIds): Promise<void> {
    const [topics, tags, conditions, medications, symptoms, goals, stages] =
      await Promise.all([
        this.topics.find({ where: { id: In(links.topic_ids ?? []) } }),
        this.tags.find({ where: { id: In(links.tag_ids ?? []) } }),
        this.conditions.find({
          where: { condition_id: In(links.condition_ids ?? []) },
        }),
        this.medications.find({
          where: { medication_id: In(links.medication_ids ?? []) },
        }),
        this.symptoms.find({ where: { id: In(links.symptom_ids ?? []) } }),
        this.goals.find({ where: { id: In(links.health_goal_ids ?? []) } }),
        this.stages.find({
          where: { id: In(links.treatment_stage_ids ?? []) },
        }),
      ]);

    const assert = (
      wanted: string[] | undefined,
      found: unknown[],
      table: string,
    ) => {
      if (!wanted?.length) return;
      if (found.length !== new Set(wanted).size) {
        throw new BadRequestException({
          error_code: 'ARTICLE_LINK_UNRESOLVED',
          message: `one or more ids do not exist in ${table}`,
          details: table,
        });
      }
    };

    assert(links.topic_ids, topics, 'content.content_topic');
    assert(links.tag_ids, tags, 'content.content_tag');
    assert(links.condition_ids, conditions, 'medication.medical_conditions');
    assert(links.medication_ids, medications, 'medication.medications');
    assert(links.symptom_ids, symptoms, 'symptom.symptoms');
    assert(links.health_goal_ids, goals, 'content.content_health_goal');
    assert(
      links.treatment_stage_ids,
      stages,
      'content.content_treatment_stage',
    );
  }

  private async assertAuthor(userId: string | null | undefined): Promise<void> {
    if (!userId) return;
    const author = await this.users.findOne({ where: { user_id: userId } });
    if (!author) {
      throw new BadRequestException({
        error_code: 'ARTICLE_AUTHOR_UNKNOWN',
        message:
          'the author must be an existing account, so the byline is attributable',
      });
    }
  }

  private async replaceLinks(
    articleId: string,
    links: ArticleLinkIds,
  ): Promise<void> {
    if (links.topic_ids) {
      await this.topicLinks.delete({ article_id: articleId });
      const primary = links.main_topic_id ?? null;
      await this.topicLinks.save(
        [...new Set(links.topic_ids)].map((topic_id, index) =>
          this.topicLinks.create({
            article_id: articleId,
            topic_id,
            is_primary: primary ? topic_id === primary : index === 0,
            weight: 1,
          }),
        ),
      );
    }
    if (links.tag_ids) {
      await this.tagLinks.delete({ article_id: articleId });
      await this.tagLinks.save(
        [...new Set(links.tag_ids)].map((tag_id) =>
          this.tagLinks.create({ article_id: articleId, tag_id, weight: 1 }),
        ),
      );
    }
    if (links.condition_ids) {
      await this.conditionLinks.delete({ article_id: articleId });
      await this.conditionLinks.save(
        [...new Set(links.condition_ids)].map((condition_id) =>
          this.conditionLinks.create({
            article_id: articleId,
            condition_id,
            weight: 1,
          }),
        ),
      );
    }
    if (links.medication_ids) {
      await this.medicationLinks.delete({ article_id: articleId });
      await this.medicationLinks.save(
        [...new Set(links.medication_ids)].map((medication_id) =>
          this.medicationLinks.create({
            article_id: articleId,
            medication_id,
            weight: 1,
          }),
        ),
      );
    }
    if (links.symptom_ids) {
      await this.symptomLinks.delete({ article_id: articleId });
      await this.symptomLinks.save(
        [...new Set(links.symptom_ids)].map((symptom_id) =>
          this.symptomLinks.create({
            article_id: articleId,
            symptom_id,
            weight: 1,
          }),
        ),
      );
    }
    if (links.health_goal_ids) {
      await this.goalLinks.delete({ article_id: articleId });
      await this.goalLinks.save(
        [...new Set(links.health_goal_ids)].map((health_goal_id) =>
          this.goalLinks.create({
            article_id: articleId,
            health_goal_id,
            weight: 1,
          }),
        ),
      );
    }
    if (links.treatment_stage_ids) {
      await this.stageLinks.delete({ article_id: articleId });
      await this.stageLinks.save(
        [...new Set(links.treatment_stage_ids)].map((stage_id) =>
          this.stageLinks.create({
            article_id: articleId,
            stage_id,
            weight: 1,
          }),
        ),
      );
    }
    if (links.journey_ids) {
      await this.journeyLinks.delete({ article_id: articleId });
      await this.journeyLinks.save(
        [...new Set(links.journey_ids)].map((journey_id, index) =>
          this.journeyLinks.create({
            article_id: articleId,
            journey_id,
            sort_order: index + 1,
            enabled: true,
          }),
        ),
      );
    }
  }

  private async replaceSources(
    articleId: string,
    sources: NonNullable<ArticleUpdateInput['sources']>,
  ): Promise<void> {
    await this.sources.delete({ article_id: articleId });
    if (!sources.length) return;
    await this.sources.save(
      sources.map((source) =>
        this.sources.create({
          article_id: articleId,
          kind: source.kind ?? 'GUIDELINE',
          title: source.title.trim(),
          url: source.url?.trim() || null,
          publisher: source.publisher?.trim() || null,
          published_on: source.published_on
            ? new Date(source.published_on)
            : null,
        }),
      ),
    );
  }
}
