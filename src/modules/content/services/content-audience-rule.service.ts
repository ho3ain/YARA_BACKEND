import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';
import { MedicalCondition } from '../../../entities/medication/medical-condition.entity';
import { Symptom } from '../../../entities/symptom/symptom.entity';
import { ContentTopic } from '../entities/content-taxonomy.entity';
import { ContentJourney } from '../entities/content-journey.entity';
import { ContentAudienceRule } from '../entities/content-audience-rule.entity';
import { AuditService } from '../../audit/services/audit.service';
import { validateAudienceRule } from '../rules/audience-rule.validator';
import { ContentAudienceEstimateService } from './content-audience-estimate.service';

export const AUDIENCE_RULE_EFFECTS = ['INCLUDE', 'EXCLUDE'] as const;
export type AudienceRuleEffect = (typeof AUDIENCE_RULE_EFFECTS)[number];

/**
 * Audience rules: authored as a structured tree, validated as ids, estimated
 * before they are used, and written only against a real article.
 *
 * The id-existence pass is the part that keeps the platform honest. A rule that
 * says `medication: "Aspirin"` cannot be validated, cannot be estimated against
 * the same rows the reader's profile uses, and quietly matches nobody; so a
 * payload that names a medication, condition, symptom, topic or journey by
 * anything other than its id is refused here, with the unresolved ids listed in
 * the error.
 */
@Injectable()
export class ContentAudienceRuleService {
  constructor(
    @InjectRepository(ContentAudienceRule)
    private readonly rules: Repository<ContentAudienceRule>,
    @InjectRepository(Medication) private readonly medications: Repository<Medication>,
    @InjectRepository(MedicalCondition)
    private readonly conditions: Repository<MedicalCondition>,
    @InjectRepository(Symptom) private readonly symptoms: Repository<Symptom>,
    @InjectRepository(ContentTopic) private readonly topics: Repository<ContentTopic>,
    @InjectRepository(ContentJourney)
    private readonly journeys: Repository<ContentJourney>,
    private readonly audit: AuditService,
    private readonly estimates: ContentAudienceEstimateService,
  ) {}

  listForArticle(articleId: string): Promise<ContentAudienceRule[]> {
    return this.rules.find({
      where: { article_id: articleId },
      order: { priority: 'ASC', created_at: 'ASC' },
    });
  }

  async upsert(params: {
    article_id: string;
    rule_id?: string | null;
    name: string;
    effect: AudienceRuleEffect;
    rule: unknown;
    reason?: string | null;
    priority?: number;
    enabled?: boolean;
    actor_user_id: string;
  }): Promise<{ rule: ContentAudienceRule; estimate: Awaited<ReturnType<ContentAudienceEstimateService['estimateRule']>> }> {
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

    const validation = validateAudienceRule(params.rule, {
      // Article rules are evaluated for one reader *and* one article, so the
      // per-article facts are legal here — but they are refused for a rule used
      // only to size a segment, where no article is in scope.
      allow_per_user_facts: true,
    });
    if (validation.errors.length) {
      throw new BadRequestException({
        error_code: 'AUDIENCE_RULE_INVALID',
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

    const row = this.rules.create({
      ...(existing ?? {}),
      article_id: params.article_id,
      name: params.name.trim(),
      effect: params.effect,
      reason: params.reason?.trim() || null,
      rule: validation.node as unknown as Record<string, unknown>,
      priority: params.priority ?? existing?.priority ?? 100,
      enabled: params.enabled ?? true,
      validated_at: new Date(),
      created_by_user_id: existing?.created_by_user_id ?? params.actor_user_id,
    });
    const saved = await this.rules.save(row);

    await this.audit.log({
      entityType: 'content.audience_rule',
      entityId: saved.id,
      action: existing ? 'update' : 'create',
      userId: params.actor_user_id,
      payload: {
        article_id: params.article_id,
        effect: saved.effect,
        name: saved.name,
        priority: saved.priority,
        enabled: saved.enabled,
        // The estimate is recorded so a later reader can see what the rule was
        // believed to cover when it was written; no reader ids are stored.
        estimated_count: estimate.estimated_count,
      },
    });

    return { rule: saved, estimate };
  }

  async remove(ruleId: string, actorUserId: string): Promise<{ deleted: true }> {
    const row = await this.rules.findOne({ where: { id: ruleId } });
    if (!row) throw new NotFoundException('AUDIENCE_RULE_NOT_FOUND');
    await this.rules.remove(row);
    await this.audit.log({
      entityType: 'content.audience_rule',
      entityId: ruleId,
      action: 'delete',
      userId: actorUserId,
      payload: { article_id: row.article_id, effect: row.effect, name: row.name },
    });
    return { deleted: true };
  }

  /**
   * Rejects ids that do not resolve to a row in the table that owns them.
   *
   * Each spec names the repository *and* the key column, so the check reads the
   * same column the rule will later be joined on — an id that exists in a
   * different table, or a name typed into an id field, fails here instead of
   * producing an audience that silently matches nobody.
   */
  private async assertIdsExist(referenced: Record<string, string[]>): Promise<void> {
    const specs = [
      { table: 'medications', repo: this.medications, field: 'medication_id' },
      { table: 'medical_conditions', repo: this.conditions, field: 'condition_id' },
      { table: 'symptoms', repo: this.symptoms, field: 'id' },
      { table: 'content_topics', repo: this.topics, field: 'id' },
      { table: 'content_journeys', repo: this.journeys, field: 'id' },
    ]
      .map((spec) => ({ ...spec, ids: referenced[spec.table] ?? [] }))
      .filter((spec) => spec.ids.length > 0);

    for (const spec of specs) {
      const rows = await spec.repo.find({
        where: { [spec.field]: In(spec.ids) } as never,
        select: [spec.field] as never,
      });
      const found = new Set(
        rows.map((row) => String((row as unknown as Record<string, unknown>)[spec.field])),
      );
      const missing = spec.ids.filter((id) => !found.has(id));
      if (missing.length) {
        throw new BadRequestException({
          error_code: 'AUDIENCE_IDS_UNRESOLVED',
          message: `"${spec.table}" has no row for the id(s) used in this rule`,
          details: [...new Set(missing)].slice(0, 10),
        });
      }
    }
  }
}
