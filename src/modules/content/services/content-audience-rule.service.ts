import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';
import { MedicalCondition } from '../../../entities/medication/medical-condition.entity';
import { Symptom } from '../../../entities/symptom/symptom.entity';
import { ContentTopic } from '../entities/content-taxonomy.entity';
import { ContentJourney } from '../entities/content-journey.entity';
import {
  CONTENT_AUDIENCE_SUBJECT_TYPES,
  ContentAudienceRule,
  ContentAudienceSubjectType,
} from '../entities/content-audience-rule.entity';
import { ContentArticle } from '../entities/content-article.entity';
import { ContentCampaign } from '../entities/content-campaign.entity';
import { ContentSegment } from '../entities/content-segment.entity';
import { AuditService } from '../../audit/services/audit.service';
import {
  assertRuleValid,
  validateAudienceRule,
} from '../rules/audience-rule.validator';
import {
  composeAudienceRules,
  EffectiveAudienceRule,
} from '../rules/audience-rule.composition';
import {
  AudienceEstimate,
  ContentAudienceEstimateService,
} from './content-audience-estimate.service';

export const AUDIENCE_RULE_EFFECTS = ['INCLUDE', 'EXCLUDE'] as const;
export type AudienceRuleEffect = (typeof AUDIENCE_RULE_EFFECTS)[number];

export interface AudienceRuleUpsertParams {
  subject_type: ContentAudienceSubjectType;
  subject_id: string;
  rule_id?: string | null;
  name: string;
  effect: AudienceRuleEffect;
  rule: unknown;
  reason?: string | null;
  priority?: number;
  enabled?: boolean;
  actor_user_id: string;
}

/**
 * Audience rules — the write side of the audience engine.
 *
 * Authored as a structured tree, validated as ids, measured for query
 * complexity, estimated against the live reader base, and stored against a
 * *subject* (an article or a campaign) rather than against a content table. The
 * subject pair is what lets a campaign, and later a notification, reuse this
 * engine instead of growing a second copy of the same rules somewhere else.
 *
 * The id-existence pass is the part that keeps the platform honest. A rule that
 * says `medication: "Aspirin"` cannot be validated, cannot be estimated against
 * the same rows the reader's profile uses, and quietly matches nobody; so a
 * payload that names a medication, condition, symptom, topic or journey by
 * anything other than its id is refused here, with the unresolved ids listed in
 * the error.
 *
 * `assertSubjectExists` is the compensation for the polymorphic subject_id: the
 * database cannot enforce the reference, so every write resolves it against the
 * table the subject type names, and `matched_rule_ids` in a preview therefore
 * never points at a row nobody can edit.
 */
@Injectable()
export class ContentAudienceRuleService {
  constructor(
    @InjectRepository(ContentAudienceRule)
    private readonly rules: Repository<ContentAudienceRule>,
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    @InjectRepository(ContentCampaign)
    private readonly campaigns: Repository<ContentCampaign>,
    @InjectRepository(ContentSegment)
    private readonly segments: Repository<ContentSegment>,
    @InjectRepository(Medication)
    private readonly medications: Repository<Medication>,
    @InjectRepository(MedicalCondition)
    private readonly conditions: Repository<MedicalCondition>,
    @InjectRepository(Symptom) private readonly symptoms: Repository<Symptom>,
    @InjectRepository(ContentTopic)
    private readonly topics: Repository<ContentTopic>,
    @InjectRepository(ContentJourney)
    private readonly journeys: Repository<ContentJourney>,
    private readonly audit: AuditService,
    private readonly estimates: ContentAudienceEstimateService,
    private readonly dataSource: DataSource,
  ) {}

  listForSubject(
    subject_type: ContentAudienceSubjectType,
    subject_id: string,
  ): Promise<ContentAudienceRule[]> {
    return this.rules.find({
      where: { subject_type, subject_id },
      order: { priority: 'ASC', created_at: 'ASC' },
    });
  }

  /**
   * Batch load for the feed and the campaign list: one query for every subject,
   * grouped by subject id. The caller composes each group with the subject's
   * segment through `composeAudienceRules`, which keeps the ordering rules in one
   * place while letting a batch request stay a single round trip.
   */
  listForSubjects(
    subject_type: ContentAudienceSubjectType,
    subject_ids: readonly string[],
  ): Promise<Map<string, ContentAudienceRule[]>> {
    if (!subject_ids.length) return Promise.resolve(new Map());
    return this.rules
      .find({
        where: { subject_type, subject_id: In([...subject_ids]) },
        order: { priority: 'ASC', created_at: 'ASC' },
      })
      .then((rows) => {
        const grouped = new Map<string, ContentAudienceRule[]>();
        for (const row of rows) {
          const list = grouped.get(row.subject_id) ?? [];
          list.push(row);
          grouped.set(row.subject_id, list);
        }
        return grouped;
      });
  }

  /** Same batch, already composed for an article audience. */
  effectiveMapForArticles(
    articles: readonly ContentArticle[],
    rulesByArticle: Map<string, ContentAudienceRule[]>,
    segments: Map<string, ContentSegment>,
  ): Map<string, EffectiveAudienceRule[]> {
    const out = new Map<string, EffectiveAudienceRule[]>();
    for (const article of articles) {
      out.set(
        article.id,
        composeAudienceRules({
          own: rulesByArticle.get(article.id) ?? [],
          segment: article.segment_id
            ? (segments.get(article.segment_id) ?? null)
            : null,
          origin: 'ARTICLE',
        }),
      );
    }
    return out;
  }

  /**
   * What the eligibility engine must evaluate for one article: its own rules,
   * plus the segment it inherits, in one sorted list. `segment_rules_loaded` is
   * false when the article has no segment, which is what the admin quality report
   * shows as "untargeted".
   */
  async effectiveForArticle(
    article: ContentArticle,
  ): Promise<EffectiveAudienceRule[]> {
    const [own, segment] = await Promise.all([
      this.listForSubject('CONTENT_ARTICLE', article.id),
      article.segment_id
        ? this.segments.findOne({ where: { id: article.segment_id } })
        : Promise.resolve(null),
    ]);
    return composeAudienceRules({ own, segment, origin: 'ARTICLE' });
  }

  async effectiveForCampaign(
    campaign: ContentCampaign,
  ): Promise<EffectiveAudienceRule[]> {
    const [own, segment] = await Promise.all([
      this.listForSubject('CAMPAIGN', campaign.id),
      campaign.segment_id
        ? this.segments.findOne({ where: { id: campaign.segment_id } })
        : Promise.resolve(null),
    ]);
    return composeAudienceRules({ own, segment, origin: 'CAMPAIGN' });
  }

  /**
   * Dry-run validation for the visual rule builder: same checks as a write, no
   * row created. The complexity metrics are part of the response so a builder can
   * show "this rule is near the budget" before an admin hits save.
   */
  validate(payload: unknown): {
    valid: boolean;
    errors: string[];
    warnings: string[];
    facts_used: string[];
    referenced_ids: Record<string, string[]>;
    metrics: ReturnType<typeof validateAudienceRule>['metrics'];
  } {
    const result = validateAudienceRule(payload, {
      allow_per_user_facts: true,
    });
    return {
      valid: result.errors.length === 0,
      errors: result.errors,
      warnings: result.warnings,
      facts_used: result.facts_used,
      referenced_ids: result.referenced_ids,
      metrics: result.metrics,
    };
  }

  /** Validation + id resolution, still without a write — what the admin "validate" button calls. */
  async validateAgainstDatabase(payload: unknown): Promise<
    ReturnType<ContentAudienceRuleService['validate']> & {
      estimate: AudienceEstimate | null;
    }
  > {
    const base = this.validate(payload);
    if (!base.valid) return { ...base, estimate: null };
    await this.assertIdsExist(base.referenced_ids);
    const estimate = await this.estimates.estimateRule(payload);
    return { ...base, estimate };
  }

  async upsert(params: AudienceRuleUpsertParams): Promise<{
    rule: ContentAudienceRule;
    estimate: AudienceEstimate;
  }> {
    if (!CONTENT_AUDIENCE_SUBJECT_TYPES.includes(params.subject_type)) {
      throw new BadRequestException({
        error_code: 'AUDIENCE_SUBJECT_TYPE_INVALID',
        message: `subject_type must be one of ${CONTENT_AUDIENCE_SUBJECT_TYPES.join(', ')}`,
      });
    }
    if (!AUDIENCE_RULE_EFFECTS.includes(params.effect)) {
      throw new BadRequestException({
        error_code: 'AUDIENCE_EFFECT_INVALID',
        message: `effect must be one of ${AUDIENCE_RULE_EFFECTS.join(', ')}`,
      });
    }
    if (params.effect === 'EXCLUDE' && !(params.reason ?? '').trim()) {
      throw new BadRequestException({
        error_code: 'EXCLUSION_REASON_REQUIRED',
        message:
          'an exclusion is a safety decision; it needs a reason so the next reviewer knows what it protects against',
      });
    }

    await this.assertSubjectExists(params.subject_type, params.subject_id);

    const validation = validateAudienceRule(params.rule, {
      // Article and campaign rules are both evaluated for one reader *and* one
      // subject, so the per-user facts are legal here.
      allow_per_user_facts: true,
    });
    if (validation.errors.length) {
      throw new BadRequestException({
        error_code: 'AUDIENCE_RULE_INVALID',
        message: 'The audience rule was rejected',
        details: validation.errors,
      });
    }

    await this.assertIdsExist(validation.referenced_ids);

    const estimate = await this.estimates.estimateRule(params.rule);

    const existing = params.rule_id
      ? await this.rules.findOne({ where: { id: params.rule_id } })
      : null;
    if (params.rule_id && !existing) {
      throw new NotFoundException('AUDIENCE_RULE_NOT_FOUND');
    }
    if (
      existing &&
      (existing.subject_type !== params.subject_type ||
        existing.subject_id !== params.subject_id)
    ) {
      throw new BadRequestException({
        error_code: 'AUDIENCE_RULE_SUBJECT_MISMATCH',
        message:
          'a rule belongs to the subject it was created for; move it by deleting and re-creating it so the audit trail stays truthful',
      });
    }

    // The rule row and its audit entry commit together: an audience that changed
    // without a record of who changed it is the exact failure mode a safety
    // exclusion must never allow.
    const saved = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ContentAudienceRule);
      const row = repo.create({
        ...(existing ?? {}),
        subject_type: params.subject_type,
        subject_id: params.subject_id,
        name: params.name.trim(),
        effect: params.effect,
        reason: params.reason?.trim() || null,
        rule: validation.node as unknown as Record<string, unknown>,
        priority: params.priority ?? existing?.priority ?? 100,
        enabled: params.enabled ?? true,
        validated_at: new Date(),
        created_by_user_id:
          existing?.created_by_user_id ?? params.actor_user_id,
      });
      const persisted = await repo.save(row);

      await this.audit.log({
        entityType: 'content.audience_rule',
        entityId: persisted.id,
        action: existing ? 'update' : 'create',
        userId: params.actor_user_id,
        payload: {
          subject_type: params.subject_type,
          subject_id: params.subject_id,
          effect: persisted.effect,
          name: persisted.name,
          priority: persisted.priority,
          enabled: persisted.enabled,
          // The estimate is recorded so a later reader can see what the rule was
          // believed to cover when it was written; no reader ids are stored.
          estimated_count: estimate.estimated_count,
          query_complexity: validation.metrics.complexity,
        },
      });
      return persisted;
    });

    return { rule: saved, estimate };
  }

  async remove(
    ruleId: string,
    actorUserId: string,
  ): Promise<{ deleted: true }> {
    const row = await this.rules.findOne({ where: { id: ruleId } });
    if (!row) throw new NotFoundException('AUDIENCE_RULE_NOT_FOUND');
    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(ContentAudienceRule).remove(row);
      await this.audit.log({
        entityType: 'content.audience_rule',
        entityId: ruleId,
        action: 'delete',
        userId: actorUserId,
        payload: {
          subject_type: row.subject_type,
          subject_id: row.subject_id,
          effect: row.effect,
          name: row.name,
        },
      });
    });
    return { deleted: true };
  }

  private async assertSubjectExists(
    subject_type: ContentAudienceSubjectType,
    subject_id: string,
  ): Promise<void> {
    const found =
      subject_type === 'CONTENT_ARTICLE'
        ? await this.articles.exist({ where: { id: subject_id } })
        : await this.campaigns.exist({ where: { id: subject_id } });
    if (!found) {
      throw new BadRequestException({
        error_code: 'AUDIENCE_SUBJECT_NOT_FOUND',
        message: `no ${subject_type} with id ${subject_id} exists to own an audience rule`,
      });
    }
  }

  /**
   * Dry run for the visual builder: structure, budget and id resolution, with
   * nothing thrown and nothing written. A builder that has to submit a rule to
   * learn why it is rejected is a builder that will tempt people to guess.
   */
  async dryRun(payload: unknown): Promise<
    ReturnType<ContentAudienceRuleService['validate']> & {
      unresolved_ids: Array<{ table: string; ids: string[] }>;
    }
  > {
    const base = this.validate(payload);
    const unresolved = await this.findUnresolvedIds(base.referenced_ids);
    return {
      ...base,
      valid: base.valid && unresolved.length === 0,
      errors: [
        ...base.errors,
        ...unresolved.map(
          (entry) => `${entry.table}: no row for ${entry.ids.join(', ')}`,
        ),
      ],
      unresolved_ids: unresolved,
    };
  }

  /**
   * Rejects ids that do not resolve to a row in the table that owns them.
   *
   * Each spec names the repository *and* the key column, so the check reads the
   * same column the rule will later be joined on - an id that exists in a
   * different table, or a name typed into an id field, fails here instead of
   * producing an audience that silently matches nobody.
   */
  private async assertIdsExist(
    referenced: Record<string, string[]>,
  ): Promise<void> {
    const unresolved = await this.findUnresolvedIds(referenced);
    if (!unresolved.length) return;
    throw new BadRequestException({
      error_code: 'AUDIENCE_IDS_UNRESOLVED',
      message:
        'the rule references ids that do not exist in the table that owns them',
      details: unresolved,
    });
  }

  private async findUnresolvedIds(
    referenced: Record<string, string[]>,
  ): Promise<Array<{ table: string; ids: string[] }>> {
    const specs = [
      { table: 'medications', repo: this.medications, field: 'medication_id' },
      {
        table: 'medical_conditions',
        repo: this.conditions,
        field: 'condition_id',
      },
      { table: 'symptoms', repo: this.symptoms, field: 'id' },
      { table: 'content_topics', repo: this.topics, field: 'id' },
      { table: 'content_journeys', repo: this.journeys, field: 'id' },
    ]
      .map((spec) => ({ ...spec, ids: referenced[spec.table] ?? [] }))
      .filter((spec) => spec.ids.length > 0);

    const unresolved: Array<{ table: string; ids: string[] }> = [];
    for (const spec of specs) {
      const rows = await spec.repo.find({
        where: { [spec.field]: In(spec.ids) } as never,
        select: [spec.field] as never,
      });
      const found = new Set(
        rows.map((row) =>
          String((row as unknown as Record<string, unknown>)[spec.field]),
        ),
      );
      const missing = [...new Set(spec.ids.filter((id) => !found.has(id)))];
      if (missing.length)
        unresolved.push({ table: spec.table, ids: missing.slice(0, 10) });
    }
    return unresolved;
  }
}
