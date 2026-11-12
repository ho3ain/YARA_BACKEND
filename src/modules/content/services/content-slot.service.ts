import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Repository } from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';
import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { ContentArticle } from '../entities/content-article.entity';
import {
  ContentAction,
  ContentActionSlot,
} from '../entities/content-action.entity';
import { ContentJourney } from '../entities/content-journey.entity';
import { ContentProduct } from '../entities/content-product.entity';
import {
  CONTENT_ACTION_KINDS,
  CONTENT_FALLBACK_ACTIONS,
  ContentActionKind,
  ContentSlotPosition,
  MAX_ACTIVE_SLOTS_PER_ARTICLE,
} from '../enums/content-slot.enum';
import { evaluateRule } from '../rules/rule-evaluator';
import { validateAudienceRule } from '../rules/audience-rule.validator';
import type {
  AudienceRuleNode,
  AudienceSubject,
} from '../rules/audience-rule.types';
import { AuditService } from '../../audit/services/audit.service';
import { ContentProductService } from './content-product.service';
import { ContentRankingService } from './content-ranking.service';

/**
 * Content Action Slots: what the app is allowed to offer inside an article, for
 * this reader, right now.
 *
 * The shape of `target` is checked per kind, because a slot whose reference does
 * not resolve is a broken button in someone's feed: a `PRODUCT` slot needs a
 * medication that exists, a `JOURNEY` slot a journey that exists, a
 * `HEALTH_RECORD` slot a measurement definition. `CUSTOM_CONTENT` is the one kind
 * that carries its own text, and only its own text.
 *
 * The MVP cap of three enabled placements is enforced here, not in the client, so
 * two editors cannot each add "one more".
 *
 * Fallbacks are resolved server-side for a reason: the client cannot know that a
 * product went out of stock, or that this reader has no medications yet and should
 * be offered the profile step instead. The result says which of the two was used,
 * so the UI can label it honestly and the interaction log can learn from it.
 */
const SLOT_POSITIONS = Object.values(ContentSlotPosition) as string[];

/** Which `target` keys each kind must carry. */
const TARGET_REQUIREMENTS: Partial<Record<ContentActionKind, string[]>> = {
  [ContentActionKind.PRODUCT]: ['medication_id'],
  [ContentActionKind.JOURNEY]: ['journey_id'],
  [ContentActionKind.HEALTH_RECORD]: ['measurement_definition_id'],
  [ContentActionKind.CUSTOM_CONTENT]: ['title'],
  [ContentActionKind.NONE]: [],
};

export interface ResolvedSlot {
  slot_id: string;
  position: ContentSlotPosition;
  kind: ContentActionKind;
  /**
   * The action's stable code (`content_action.code`).
   *
   * `kind` says which family a slot belongs to; it does not say which screen in
   * the app can carry it out. Two REMINDER slots — "take the evening dose" and
   * "log a measurement" — are the same kind and different journeys, so the client
   * needs the code the action catalogue was written with. Null only for a slot the
   * reader is being shown without an action behind it, which does not happen today.
   */
  code: string | null;
  title: string;
  description: string | null;
  target: Record<string, unknown> | null;
  fallback_used: boolean;
  /** Why a fallback replaced the primary offer, for the interaction log. */
  fallback_reason:
    'DISPLAY_CONDITION' | 'PRODUCT_UNAVAILABLE' | 'ACTION_DISABLED' | null;
}

@Injectable()
export class ContentSlotService {
  constructor(
    @InjectRepository(ContentActionSlot)
    private readonly slots: Repository<ContentActionSlot>,
    @InjectRepository(ContentAction)
    private readonly actions: Repository<ContentAction>,
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    @InjectRepository(Medication)
    private readonly medications: Repository<Medication>,
    @InjectRepository(ContentJourney)
    private readonly journeys: Repository<ContentJourney>,
    @InjectRepository(MeasurementDefinition)
    private readonly definitions: Repository<MeasurementDefinition>,
    @InjectRepository(ContentProduct)
    private readonly products: Repository<ContentProduct>,
    private readonly productEligibility: ContentProductService,
    private readonly ranking: ContentRankingService,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async upsert(params: {
    article_id: string;
    slot_id?: string | null;
    action_id: string;
    position: ContentSlotPosition;
    sort_order?: number;
    display_condition?: unknown | null;
    fallback_action_id?: string | null;
    required?: boolean;
    enabled?: boolean;
    actor_user_id: string;
  }): Promise<ContentActionSlot> {
    const article = await this.articles.findOne({
      where: { id: params.article_id },
    });
    if (!article) throw new NotFoundException('ARTICLE_NOT_FOUND');

    if (!SLOT_POSITIONS.includes(params.position)) {
      throw new BadRequestException({
        error_code: 'SLOT_POSITION_INVALID',
        message: `position must be one of ${SLOT_POSITIONS.join(', ')}`,
      });
    }

    const action = await this.actions.findOne({
      where: { id: params.action_id },
    });
    if (!action) throw new NotFoundException('CONTENT_ACTION_NOT_FOUND');
    if (!CONTENT_ACTION_KINDS.includes(action.kind)) {
      throw new BadRequestException({
        error_code: 'SLOT_ACTION_KIND_UNKNOWN',
        message: `the action carries an unknown kind "${action.kind}"`,
      });
    }
    await this.assertTarget(action);

    if (params.fallback_action_id) {
      const fallback = await this.actions.findOne({
        where: { id: params.fallback_action_id },
      });
      if (!fallback) throw new NotFoundException('FALLBACK_ACTION_NOT_FOUND');
      if (!CONTENT_FALLBACK_ACTIONS.includes(fallback.kind)) {
        throw new BadRequestException({
          error_code: 'FALLBACK_KIND_INVALID',
          message: `a fallback must be one of ${CONTENT_FALLBACK_ACTIONS.join(', ')}; got ${fallback.kind}`,
        });
      }
    }

    if (params.display_condition) {
      const validation = validateAudienceRule(params.display_condition, {
        allow_per_user_facts: true,
      });
      if (validation.errors.length) {
        throw new BadRequestException({
          error_code: 'SLOT_CONDITION_INVALID',
          details: validation.errors,
        });
      }
    }

    const existing = params.slot_id
      ? await this.slots.findOne({ where: { id: params.slot_id } })
      : null;
    if (params.slot_id && !existing)
      throw new NotFoundException('SLOT_NOT_FOUND');

    const enabled = params.enabled ?? true;
    // The ceiling is read from the stored ranking configuration, so the product
    // team can move the limit without a deploy and the backend still enforces it.
    const { max_active_slots: maxActiveSlots } =
      await this.ranking.resolveWeights();
    if (enabled) {
      const others = await this.slots.count({
        where: { article_id: params.article_id, enabled: true },
      });
      const countsTowardLimit =
        existing?.enabled === true ? others - 1 : others;
      if (countsTowardLimit >= maxActiveSlots) {
        throw new BadRequestException({
          error_code: 'SLOT_LIMIT_EXCEEDED',
          message: `an article may carry at most ${maxActiveSlots} enabled slots under the current configuration`,
        });
      }
    }

    const saved = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ContentActionSlot);
      const persisted = await repo.save(
        repo.create({
          ...(existing ?? {}),
          article_id: params.article_id,
          action_id: action.id,
          position: params.position,
          sort_order: params.sort_order ?? existing?.sort_order ?? 1,
          display_condition:
            params.display_condition === undefined
              ? (existing?.display_condition ?? null)
              : (params.display_condition as Record<string, unknown> | null),
          fallback_action_id:
            params.fallback_action_id ?? existing?.fallback_action_id ?? null,
          required: params.required ?? existing?.required ?? false,
          enabled,
        }),
      );

      await this.audit.log({
        entityType: 'content.action_slot',
        entityId: persisted.id,
        action: existing ? 'update' : 'create',
        userId: params.actor_user_id,
        payload: {
          article_id: params.article_id,
          action_id: persisted.action_id,
          position: persisted.position,
          required: persisted.required,
          enabled: persisted.enabled,
          max_active_slots: maxActiveSlots,
        },
      });
      return persisted;
    });

    return saved;
  }

  async createAction(params: {
    code: string;
    kind: ContentActionKind;
    title: string;
    description?: string | null;
    target?: Record<string, unknown> | null;
    actor_user_id: string;
  }): Promise<ContentAction> {
    const row = this.actions.create({
      code: params.code.trim(),
      kind: params.kind,
      title: params.title.trim(),
      description: params.description?.trim() || null,
      target: params.target ?? null,
      enabled: true,
    });
    await this.assertTarget(row);
    const saved = await this.actions.save(row);
    await this.audit.log({
      entityType: 'content.action',
      entityId: saved.id,
      action: 'create',
      userId: params.actor_user_id,
      payload: { kind: saved.kind, code: saved.code },
    });
    return saved;
  }

  listActions(): Promise<ContentAction[]> {
    return this.actions.find({
      where: { enabled: true },
      order: { code: 'ASC' },
    });
  }

  listForArticle(articleId: string): Promise<ContentActionSlot[]> {
    return this.slots.find({
      where: { article_id: articleId },
      relations: { action: true, fallback_action: true },
      order: { sort_order: 'ASC' },
    });
  }

  async remove(
    slotId: string,
    actorUserId: string,
  ): Promise<{ deleted: true }> {
    const row = await this.slots.findOne({ where: { id: slotId } });
    if (!row) throw new NotFoundException('SLOT_NOT_FOUND');
    await this.slots.remove(row);
    await this.audit.log({
      entityType: 'content.action_slot',
      entityId: slotId,
      action: 'delete',
      userId: actorUserId,
      payload: { article_id: row.article_id },
    });
    return { deleted: true };
  }

  /**
   * Decides what each enabled slot actually offers this reader.
   *
   * A slot is dropped entirely (rather than shown with a dead button) when its
   * display condition says no and there is no fallback; and a product slot whose
   * medication cannot be obtained right now is exactly that case, which is why
   * the fallback exists.
   */
  async resolveForReader(
    articleId: string,
    subject: AudienceSubject,
    now: Date = new Date(),
  ): Promise<ResolvedSlot[]> {
    const slots = await this.listForArticle(articleId);
    if (!slots.length) return [];

    const products = await this.products.find({
      where: { article_id: articleId, enabled: true },
    });
    const eligibility = await this.productEligibility.eligibilityFor(products);

    const resolved: ResolvedSlot[] = [];
    for (const slot of slots) {
      if (!slot.enabled || !slot.action || !slot.action.enabled) continue;

      const condition =
        slot.display_condition as unknown as AudienceRuleNode | null;
      const conditionAllows = condition
        ? evaluateRule(condition, subject, now)
        : true;

      const slotProducts = products.filter(
        (product) => product.slot_id === slot.id,
      );
      const productAvailable =
        slot.action.kind !== ContentActionKind.PRODUCT ||
        slotProducts.some((product) => eligibility.get(product.id)?.eligible);

      const reason: ResolvedSlot['fallback_reason'] = !conditionAllows
        ? 'DISPLAY_CONDITION'
        : !productAvailable
          ? 'PRODUCT_UNAVAILABLE'
          : null;

      if (!reason) {
        resolved.push({
          slot_id: slot.id,
          position: slot.position as ContentSlotPosition,
          kind: slot.action.kind,
          code: slot.action.code,
          title: slot.action.title,
          description: slot.action.description,
          target: slot.action.target,
          fallback_used: false,
          fallback_reason: null,
        });
        continue;
      }

      const fallback = slot.fallback_action;
      if (
        !fallback ||
        !fallback.enabled ||
        fallback.kind === ContentActionKind.NONE
      )
        continue;
      resolved.push({
        slot_id: slot.id,
        position: slot.position as ContentSlotPosition,
        kind: fallback.kind,
        code: fallback.code,
        title: fallback.title,
        description: fallback.description,
        target: fallback.target,
        fallback_used: true,
        fallback_reason: reason,
      });
    }
    return resolved;
  }

  /**
   * Resolve one standalone action for a reader — the campaign CTA case.
   *
   * A campaign's call to action is the same object an article slot holds
   * (`content_action`), so it goes through the same target check and the same
   * "is this actually reachable for this reader" question. Product actions are
   * refused here on purpose: product availability is decided per
   * `content_product` row attached to an article, and a campaign-level product CTA
   * would be a click that skipped that check. The error names the alternative
   * instead of quietly pretending it worked.
   */
  resolveActionForReader(
    action: Pick<
      ContentAction,
      'kind' | 'code' | 'title' | 'description' | 'target' | 'enabled'
    >,
    _subject: AudienceSubject,
  ): ResolvedSlot | null {
    if (!action.enabled || action.kind === ContentActionKind.NONE) return null;
    if (action.kind === ContentActionKind.PRODUCT) {
      throw new BadRequestException({
        error_code: 'CAMPAIGN_PRODUCT_CTA_NOT_SUPPORTED',
        message:
          "a campaign CTA cannot point straight at a product; attach the product to a slot on the campaign's article, where stock and eligibility are checked",
      });
    }
    return {
      slot_id: 'campaign_cta',
      position: 'END' as ContentSlotPosition,
      kind: action.kind,
      code: action.code,
      title: action.title,
      description: action.description,
      target: action.target,
      fallback_used: false,
      fallback_reason: null,
    };
  }

  /** The per-kind target check, shared by slot creation and action creation. */
  private async assertTarget(
    action: Pick<ContentAction, 'kind' | 'target'>,
  ): Promise<void> {
    const required = TARGET_REQUIREMENTS[action.kind];
    const target = action.target ?? {};

    if (required) {
      const missing = required.filter(
        (key) => typeof target[key] !== 'string' || !target[key].trim(),
      );
      if (missing.length) {
        throw new BadRequestException({
          error_code: 'SLOT_TARGET_INCOMPLETE',
          message: `a ${action.kind} slot needs ${missing
            .map((key) => `"${key}"`)
            .join(', ')} in its target`,
        });
      }
    }

    if (action.kind === ContentActionKind.PRODUCT) {
      const medicationId = String(target.medication_id);
      const found = await this.medications.findOne({
        where: { medication_id: medicationId },
      });
      if (!found) {
        throw new BadRequestException({
          error_code: 'SLOT_MEDICATION_UNKNOWN',
          message:
            'the slot points at a medication that is not in the catalogue',
        });
      }
    }

    if (action.kind === ContentActionKind.JOURNEY) {
      const journeyId = String(target.journey_id);
      const found = await this.journeys.findOne({ where: { id: journeyId } });
      if (!found) throw new BadRequestException('SLOT_JOURNEY_UNKNOWN');
    }

    if (action.kind === ContentActionKind.HEALTH_RECORD) {
      const definitionId = String(target.measurement_definition_id);
      const found = await this.definitions.findOne({
        where: { id: definitionId },
      });
      if (!found)
        throw new BadRequestException('SLOT_MEASUREMENT_DEFINITION_UNKNOWN');
    }
  }
}
