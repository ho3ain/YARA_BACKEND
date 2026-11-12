import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  ContentHealthGoal,
  ContentTag,
  ContentTopic,
  ContentTreatmentStage,
} from '../entities/content-taxonomy.entity';
import { ContentArticleTopic } from '../entities/content-article-link.entity';
import { AuditService } from '../../audit/services/audit.service';
import {
  AUDIENCE_FACTS_NOT_SUPPORTED,
  MAX_RULE_DEPTH,
  MAX_GROUP_SIZE,
  MAX_PREDICATES,
} from '../rules/audience-rule.types';

/**
 * Topics, tags, health goals and treatment stages, as editable rows.
 *
 * The limits of the rule language (nesting depth, group size, predicate count)
 * are served here too, so an admin client can describe them without hard-coding
 * a copy of them that would go stale.
 *
 * A topic that an article still references cannot be deleted: the reference is
 * `ON DELETE CASCADE` on the link table, and letting an admin wipe a topic would
 * silently delete the classification of every article that used it. Retiring one
 * is done with `enabled: false`.
 */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,118}$/;

@Injectable()
export class ContentTaxonomyService {
  constructor(
    @InjectRepository(ContentTopic)
    private readonly topics: Repository<ContentTopic>,
    @InjectRepository(ContentTag) private readonly tags: Repository<ContentTag>,
    @InjectRepository(ContentHealthGoal)
    private readonly goals: Repository<ContentHealthGoal>,
    @InjectRepository(ContentTreatmentStage)
    private readonly stages: Repository<ContentTreatmentStage>,
    @InjectRepository(ContentArticleTopic)
    private readonly articleTopics: Repository<ContentArticleTopic>,
    private readonly audit: AuditService,
  ) {}

  limits() {
    return {
      max_rule_depth: MAX_RULE_DEPTH,
      max_group_size: MAX_GROUP_SIZE,
      max_predicates: MAX_PREDICATES,
      facts_supported: [
        'ROLE',
        'AGE',
        'GENDER',
        'ACCOUNT_STATUS',
        'CONDITION',
        'MEDICATION',
        'SYMPTOM',
        'ADHERENCE',
        'TREATMENT_STAGE',
        'HAS_ACTIVE_MEDICATION',
        'HAS_ACTIVE_TREATMENT',
        'CAREGIVER_STATUS',
        'PROFILE_COMPLETION',
        'LAST_ACTIVITY',
        'REFILL_REQUEST',
        'CONTENT_ENGAGED',
        'CONTENT_SAVED_TOPIC',
        'CONTENT_LESS_LIKE',
        'JOURNEY_ENROLLED',
      ],
      // Same registry the validator quotes, so the rule builder and the error
      // message can never drift into two different stories.
      facts_not_supported: AUDIENCE_FACTS_NOT_SUPPORTED,
    };
  }

  listTopics(): Promise<ContentTopic[]> {
    return this.topics.find({
      relations: { parent: true },
      order: { name: 'ASC' },
    });
  }

  async createTopic(params: {
    slug: string;
    name: string;
    description?: string | null;
    parent_id?: string | null;
    actor_user_id: string;
  }): Promise<ContentTopic> {
    const slug = normaliseSlug(params.slug);
    if (await this.topics.count({ where: { slug } })) {
      throw new ConflictException({
        error_code: 'TOPIC_SLUG_TAKEN',
        message: slug,
      });
    }
    if (params.parent_id) {
      const parent = await this.topics.findOne({
        where: { id: params.parent_id },
      });
      if (!parent) throw new BadRequestException('TOPIC_PARENT_UNKNOWN');
    }

    const saved = await this.topics.save(
      this.topics.create({
        slug,
        name: params.name.trim(),
        description: params.description?.trim() || null,
        parent_id: params.parent_id ?? null,
        enabled: true,
        is_system: false,
      }),
    );
    await this.audit.log({
      entityType: 'content.topic',
      entityId: saved.id,
      action: 'create',
      userId: params.actor_user_id,
      payload: { slug },
    });
    return saved;
  }

  async updateTopic(params: {
    id: string;
    name?: string;
    description?: string | null;
    parent_id?: string | null;
    enabled?: boolean;
    actor_user_id: string;
  }): Promise<ContentTopic> {
    const topic = await this.topics.findOne({ where: { id: params.id } });
    if (!topic) throw new NotFoundException('TOPIC_NOT_FOUND');
    if (params.enabled === false && (await this.inUse(topic.id))) {
      throw new BadRequestException({
        error_code: 'TOPIC_IN_USE',
        message:
          'articles still reference this topic; disabling it hides it from new selections, and deleting it would take their classification with it',
      });
    }
    const saved = await this.topics.save(
      this.topics.merge(topic, {
        ...(params.name ? { name: params.name.trim() } : {}),
        ...(params.description !== undefined
          ? { description: params.description?.trim() || null }
          : {}),
        ...(params.parent_id !== undefined
          ? { parent_id: params.parent_id }
          : {}),
        ...(params.enabled !== undefined ? { enabled: params.enabled } : {}),
      }),
    );
    await this.audit.log({
      entityType: 'content.topic',
      entityId: saved.id,
      action: 'update',
      userId: params.actor_user_id,
      payload: { enabled: saved.enabled },
    });
    return saved;
  }

  async removeTopic(
    topicId: string,
    actorUserId: string,
  ): Promise<{ deleted: boolean; reason?: string }> {
    const topic = await this.topics.findOne({ where: { id: topicId } });
    if (!topic) throw new NotFoundException('TOPIC_NOT_FOUND');
    if (topic.is_system) {
      return {
        deleted: false,
        reason: 'system topics stay; disable a copy instead',
      };
    }
    if (await this.inUse(topicId)) {
      return {
        deleted: false,
        reason:
          'still referenced by articles — disable it, or move those articles first',
      };
    }
    await this.topics.remove(topic);
    await this.audit.log({
      entityType: 'content.topic',
      entityId: topicId,
      action: 'delete',
      userId: actorUserId,
      payload: { slug: topic.slug },
    });
    return { deleted: true };
  }

  listTags(): Promise<ContentTag[]> {
    return this.tags.find({ order: { name: 'ASC' }, take: 500 });
  }

  async createTag(params: {
    slug: string;
    name: string;
    actor_user_id: string;
  }): Promise<ContentTag> {
    const slug = normaliseSlug(params.slug);
    if (await this.tags.count({ where: { slug } })) {
      throw new ConflictException({
        error_code: 'TAG_SLUG_TAKEN',
        message: slug,
      });
    }
    return this.tags.save(
      this.tags.create({ slug, name: params.name.trim(), enabled: true }),
    );
  }

  listGoals(): Promise<ContentHealthGoal[]> {
    return this.goals.find({ order: { code: 'ASC' } });
  }

  async createGoal(params: {
    code: string;
    name: string;
    description?: string | null;
    actor_user_id: string;
  }): Promise<ContentHealthGoal> {
    const code = params.code.trim().toUpperCase();
    if (await this.goals.count({ where: { code } })) {
      throw new ConflictException({
        error_code: 'GOAL_CODE_TAKEN',
        message: code,
      });
    }
    return this.goals.save(
      this.goals.create({
        code,
        name: params.name.trim(),
        description: params.description?.trim() || null,
        enabled: true,
      }),
    );
  }

  listStages(): Promise<ContentTreatmentStage[]> {
    return this.stages.find({ order: { sequence: 'ASC' } });
  }

  async createStage(params: {
    code: string;
    name: string;
    sequence?: number;
    actor_user_id: string;
  }): Promise<ContentTreatmentStage> {
    const code = params.code.trim().toUpperCase();
    if (await this.stages.count({ where: { code } })) {
      throw new ConflictException({
        error_code: 'STAGE_CODE_TAKEN',
        message: code,
      });
    }
    return this.stages.save(
      this.stages.create({
        code,
        name: params.name.trim(),
        sequence: params.sequence ?? 0,
        enabled: true,
      }),
    );
  }

  private inUse(topicId: string): Promise<boolean> {
    return this.articleTopics
      .count({ where: { topic_id: topicId } })
      .then((count) => count > 0);
  }
}

function normaliseSlug(value: string): string {
  const slug = value.trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug)) {
    throw new BadRequestException({
      error_code: 'SLUG_INVALID',
      message: 'a slug is lower-case letters, digits and single hyphens',
    });
  }
  return slug;
}
