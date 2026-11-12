import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { ContentSegment } from '../entities/content-segment.entity';
import { ContentArticle } from '../entities/content-article.entity';
import { ContentCampaign } from '../entities/content-campaign.entity';
import { AuditService } from '../../audit/services/audit.service';
import { validateAudienceRule } from '../rules/audience-rule.validator';
import {
  AudienceEstimate,
  ContentAudienceEstimateService,
} from './content-audience-estimate.service';

export interface SegmentInput {
  segment_id?: string | null;
  slug: string;
  name: string;
  description?: string | null;
  purpose?: string | null;
  rule: unknown;
  enabled?: boolean;
  actor_user_id: string;
}

/**
 * Saved audience definitions — the Segment Engine foundation.
 *
 * A segment is one validated rule tree with a slug, so an audience can be
 * authored once and referenced by many articles and campaigns. That is the
 * difference between targeting as a shared capability and targeting as a field
 * on one entity: change the segment, and everything that inherits it changes,
 * with the same evaluator and the same compiled SQL deciding who is in.
 *
 * What this deliberately does not do: no member lists, no exports, no "sync to
 * CRM", no bulk send. `last_estimate_*` is an aggregate snapshot for the admin
 * list view, and the only way to get a fresh number is to run `estimate`, which
 * counts rows in the database and returns a count and a per-role breakdown.
 */
@Injectable()
export class ContentSegmentService {
  constructor(
    @InjectRepository(ContentSegment)
    private readonly segments: Repository<ContentSegment>,
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    @InjectRepository(ContentCampaign)
    private readonly campaigns: Repository<ContentCampaign>,
    private readonly audit: AuditService,
    private readonly estimates: ContentAudienceEstimateService,
    private readonly dataSource: DataSource,
  ) {}

  list(
    params: { enabled_only?: boolean; page?: number; per_page?: number } = {},
  ): Promise<{
    items: ContentSegment[];
    total: number;
    page: number;
    per_page: number;
  }> {
    const page = Math.max(1, params.page ?? 1);
    const per_page = Math.min(100, Math.max(1, params.per_page ?? 20));
    return this.segments
      .findAndCount({
        where: params.enabled_only ? { enabled: true } : {},
        order: { updated_at: 'DESC' },
        skip: (page - 1) * per_page,
        take: per_page,
      })
      .then(([items, total]) => ({ items, total, page, per_page }));
  }

  async detail(segmentId: string): Promise<{
    segment: ContentSegment;
    estimate: AudienceEstimate;
    usage: { articles: number; campaigns: number };
  }> {
    const segment = await this.segments.findOne({ where: { id: segmentId } });
    if (!segment) throw new NotFoundException('CONTENT_SEGMENT_NOT_FOUND');
    const [estimate, articles, campaigns] = await Promise.all([
      this.estimates.estimateRule(segment.rule),
      this.articles.count({ where: { segment_id: segmentId } }),
      this.campaigns.count({ where: { segment_id: segmentId } }),
    ]);
    return { segment, estimate, usage: { articles, campaigns } };
  }

  async upsert(
    input: SegmentInput,
  ): Promise<{ segment: ContentSegment; estimate: AudienceEstimate }> {
    const slug = (input.slug ?? '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,127}$/.test(slug)) {
      throw new BadRequestException({
        error_code: 'CONTENT_SEGMENT_SLUG_INVALID',
        message:
          'slug must be 3-128 characters of lower-case letters, digits or hyphens',
      });
    }

    const validation = validateAudienceRule(input.rule, {
      allow_per_user_facts: true,
    });
    if (validation.errors.length) {
      throw new BadRequestException({
        error_code: 'AUDIENCE_RULE_INVALID',
        message: 'The segment rule was rejected',
        details: validation.errors,
      });
    }

    const estimate = await this.estimates.estimateRule(input.rule);

    const existing = input.segment_id
      ? await this.segments.findOne({ where: { id: input.segment_id } })
      : null;
    if (input.segment_id && !existing)
      throw new NotFoundException('CONTENT_SEGMENT_NOT_FOUND');

    const clash = await this.segments.findOne({ where: { slug } });
    if (clash && clash.id !== existing?.id) {
      throw new ConflictException({
        error_code: 'CONTENT_SEGMENT_SLUG_TAKEN',
        message: `a segment with slug "${slug}" already exists`,
      });
    }

    const segment = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ContentSegment);
      const row = repo.create({
        ...(existing ?? {}),
        slug,
        name: (input.name ?? '').trim(),
        description: input.description?.trim() || null,
        purpose: input.purpose?.trim() || null,
        rule: validation.node as unknown as Record<string, unknown>,
        enabled: input.enabled ?? existing?.enabled ?? true,
        validated_at: new Date(),
        last_estimate_count: estimate.estimated_count,
        last_estimate_breakdown: {
          breakdown_by_role: estimate.breakdown_by_role,
          warnings: estimate.warnings,
          population_size: estimate.population_size,
        },
        last_estimate_at: new Date(),
        created_by_user_id: existing?.created_by_user_id ?? input.actor_user_id,
      });
      const saved = await repo.save(row);
      await this.audit.log({
        entityType: 'content.segment',
        entityId: saved.id,
        action: existing ? 'update' : 'create',
        userId: input.actor_user_id,
        payload: {
          slug: saved.slug,
          enabled: saved.enabled,
          estimated_count: estimate.estimated_count,
          query_complexity: validation.metrics.complexity,
          // Aggregate only: an audit row must never carry a reader list.
          warnings: estimate.warnings,
        },
      });
      return saved;
    });

    return { segment, estimate };
  }

  async estimate(
    segmentId: string,
    actorUserId: string,
  ): Promise<AudienceEstimate> {
    const segment = await this.segments.findOne({ where: { id: segmentId } });
    if (!segment) throw new NotFoundException('CONTENT_SEGMENT_NOT_FOUND');
    const estimate = await this.estimates.estimateRule(segment.rule);
    // The snapshot is refreshed as a side effect on purpose: the list view shows
    // it, and showing a stale number next to a fresh answer would be worse.
    await this.segments.update(
      { id: segmentId },
      {
        last_estimate_count: estimate.estimated_count,
        last_estimate_breakdown: {
          breakdown_by_role: estimate.breakdown_by_role,
          warnings: estimate.warnings,
          population_size: estimate.population_size,
        },
        last_estimate_at: new Date(),
      },
    );
    await this.audit.log({
      entityType: 'content.segment',
      entityId: segmentId,
      action: 'estimate',
      userId: actorUserId,
      payload: {
        estimated_count: estimate.estimated_count,
        slug: segment.slug,
      },
    });
    return estimate;
  }

  async remove(
    segmentId: string,
    actorUserId: string,
  ): Promise<{ deleted: true }> {
    const segment = await this.segments.findOne({ where: { id: segmentId } });
    if (!segment) throw new NotFoundException('CONTENT_SEGMENT_NOT_FOUND');
    const [articles, campaigns] = await Promise.all([
      this.articles.count({ where: { segment_id: segmentId } }),
      this.campaigns.count({ where: { segment_id: segmentId } }),
    ]);
    if (articles + campaigns > 0) {
      throw new ConflictException({
        error_code: 'CONTENT_SEGMENT_IN_USE',
        message: `${articles} article(s) and ${campaigns} campaign(s) still reference this segment`,
        details: { articles, campaigns },
      });
    }
    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(ContentSegment).remove(segment);
      await this.audit.log({
        entityType: 'content.segment',
        entityId: segmentId,
        action: 'delete',
        userId: actorUserId,
        payload: { slug: segment.slug },
      });
    });
    return { deleted: true };
  }
}
