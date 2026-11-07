import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  EntityTarget,
  FindOptionsWhere,
} from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CaseFormSchema,
  PricingConfig,
  ServiceIntent,
  ServicePolicy,
  ServiceTopic,
  ServiceTypeConfig,
  SlaPolicy,
} from '../entities/service-catalog.entity';
import type {
  CreateFormSchemaDto,
  UpsertIntentDto,
  UpsertPricingDto,
  UpsertSlaDto,
  UpsertPolicyDto,
  UpsertServiceTypeDto,
  UpsertTopicDto,
} from '../dto/catalog.dto';
import { PHARMACIST_DOMAIN, safeMetadata } from './helpers';
import { PolicyRegistryService } from './policy-registry.service';
import { SERVICE_DOMAINS, type ServiceDomain } from '../constants';

/**
 * Admin-managed catalog. Every change creates a NEW version; historical cases
 * keep their snapshot. No Topic/Intent/tariff/SLA value is hardcoded here.
 */
@Injectable()
export class CatalogAdminService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly rls: RlsContextService,
    private readonly policies: PolicyRegistryService,
  ) {}

  private async nextVersion<T extends { version: number }>(
    manager: EntityManager,
    entity: EntityTarget<T>,
    where: Record<string, unknown>,
  ): Promise<number> {
    const rows = await manager
      .getRepository<T>(entity)
      .find({ where: where as FindOptionsWhere<T> });
    return rows.reduce((max, row) => Math.max(max, row.version), 0) + 1;
  }

  private async deactivate<T extends { active: boolean }>(
    manager: EntityManager,
    entity: EntityTarget<T>,
    where: Record<string, unknown>,
  ): Promise<void> {
    const repo = manager.getRepository<T>(entity);
    const rows = await repo.find({ where: where as FindOptionsWhere<T> });
    for (const row of rows) {
      row.active = false;
      await repo.save(row);
    }
  }

  private async auditUpsert(
    manager: EntityManager,
    actor: AuthenticatedUser,
    entityType: string,
    entityId: string,
    action: string,
  ): Promise<void> {
    await this.audit.log({
      entityManager: manager,
      entityType,
      entityId,
      action,
      userId: actor.user_id,
      payload: safeMetadata({ action }),
    });
  }

  private transactional<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.rls.withService('pharmacist-ops', work);
  }

  private adminTransaction<T>(
    actor: AuthenticatedUser,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.rls.withAdmin(actor, work);
  }

  async listServiceTypes(): Promise<ServiceTypeConfig[]> {
    return this.transactional((manager) =>
      manager.getRepository(ServiceTypeConfig).find({
        where: { domain: PHARMACIST_DOMAIN },
        order: { version: 'DESC' },
      }),
    );
  }

  async upsertServiceType(
    actor: AuthenticatedUser,
    dto: UpsertServiceTypeDto,
  ): Promise<ServiceTypeConfig> {
    return this.adminTransaction(actor, async (manager) => {
      const repo = manager.getRepository(ServiceTypeConfig);
      const rawDomain = dto.domain ?? PHARMACIST_DOMAIN;
      if (!SERVICE_DOMAINS.includes(rawDomain as ServiceDomain)) {
        throw new BadRequestException('SERVICE_DOMAIN_NOT_SUPPORTED');
      }
      const domain = rawDomain as ServiceDomain;
      const active = dto.active ?? true;
      if (active) {
        await this.deactivate(manager, ServiceTypeConfig, {
          domain,
          key: dto.key,
          active: true,
        });
      }
      const row = repo.create({
        domain,
        key: dto.key,
        name_fa: dto.nameFa,
        version: await this.nextVersion(manager, ServiceTypeConfig, {
          domain,
          key: dto.key,
        }),
        active,
        effective_from: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : new Date(),
        validation_status: 'validated',
        schema_version: 1,
        form_schema_id: dto.formSchemaId ?? null,
      });
      const saved = await repo.save(row);
      await this.auditUpsert(
        manager,
        actor,
        'service_type_config',
        saved.service_type_id,
        'catalog.service_type.upserted',
      );
      return saved;
    });
  }

  async listTopics(): Promise<ServiceTopic[]> {
    return this.transactional((manager) =>
      manager.getRepository(ServiceTopic).find({
        where: { domain: PHARMACIST_DOMAIN },
        order: { sort_order: 'ASC', version: 'DESC' },
      }),
    );
  }

  async upsertTopic(
    actor: AuthenticatedUser,
    dto: UpsertTopicDto,
  ): Promise<ServiceTopic> {
    return this.adminTransaction(actor, async (manager) => {
      const repo = manager.getRepository(ServiceTopic);
      const active = dto.active ?? true;
      if (active) {
        await this.deactivate(manager, ServiceTopic, {
          domain: PHARMACIST_DOMAIN,
          key: dto.key,
          active: true,
        });
      }
      const row = repo.create({
        domain: PHARMACIST_DOMAIN,
        key: dto.key,
        name_fa: dto.nameFa,
        version: await this.nextVersion(manager, ServiceTopic, {
          domain: PHARMACIST_DOMAIN,
          key: dto.key,
        }),
        parent_topic_id: dto.parentTopicId ?? null,
        group_key: dto.groupKey ?? null,
        sort_order: dto.sortOrder ?? 0,
        form_schema_id: dto.formSchemaId ?? null,
        out_of_scope: dto.outOfScope ?? false,
        active,
        effective_from: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : new Date(),
        validation_status: 'validated',
        schema_version: 1,
      });
      const saved = await repo.save(row);
      await this.auditUpsert(
        manager,
        actor,
        'service_topic',
        saved.topic_id,
        'catalog.topic.upserted',
      );
      return saved;
    });
  }

  async listIntents(): Promise<ServiceIntent[]> {
    return this.transactional((manager) =>
      manager.getRepository(ServiceIntent).find({
        where: { domain: PHARMACIST_DOMAIN },
        order: { sort_order: 'ASC', version: 'DESC' },
      }),
    );
  }

  async upsertIntent(
    actor: AuthenticatedUser,
    dto: UpsertIntentDto,
  ): Promise<ServiceIntent> {
    return this.adminTransaction(actor, async (manager) => {
      const repo = manager.getRepository(ServiceIntent);
      const active = dto.active ?? true;
      if (active) {
        await this.deactivate(manager, ServiceIntent, {
          domain: PHARMACIST_DOMAIN,
          key: dto.key,
          active: true,
        });
      }
      const row = repo.create({
        domain: PHARMACIST_DOMAIN,
        key: dto.key,
        name_fa: dto.nameFa,
        version: await this.nextVersion(manager, ServiceIntent, {
          domain: PHARMACIST_DOMAIN,
          key: dto.key,
        }),
        group_key: dto.groupKey ?? null,
        sort_order: dto.sortOrder ?? 0,
        form_schema_id: dto.formSchemaId ?? null,
        requires_review: dto.requiresReview ?? false,
        active,
        effective_from: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : new Date(),
        validation_status: 'validated',
        schema_version: 1,
      });
      const saved = await repo.save(row);
      await this.auditUpsert(
        manager,
        actor,
        'service_intent',
        saved.intent_id,
        'catalog.intent.upserted',
      );
      return saved;
    });
  }

  async listForms(): Promise<CaseFormSchema[]> {
    return this.transactional((manager) =>
      manager.getRepository(CaseFormSchema).find({
        where: { domain: PHARMACIST_DOMAIN },
        order: { version: 'DESC' },
      }),
    );
  }

  async createFormSchema(
    actor: AuthenticatedUser,
    dto: CreateFormSchemaDto,
  ): Promise<CaseFormSchema> {
    this.assertFormSchema(dto.schema);
    return this.adminTransaction(actor, async (manager) => {
      const repo = manager.getRepository(CaseFormSchema);
      const active = dto.active ?? true;
      if (active) {
        await this.deactivate(manager, CaseFormSchema, {
          domain: PHARMACIST_DOMAIN,
          key: dto.key,
          active: true,
        });
      }
      const row = repo.create({
        domain: PHARMACIST_DOMAIN,
        key: dto.key,
        version: await this.nextVersion(manager, CaseFormSchema, {
          domain: PHARMACIST_DOMAIN,
          key: dto.key,
        }),
        schema: dto.schema,
        active,
        effective_from: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : new Date(),
        validation_status: 'validated',
      });
      const saved = await repo.save(row);
      await this.auditUpsert(
        manager,
        actor,
        'case_form_schema',
        saved.form_schema_id,
        'catalog.form.upserted',
      );
      return saved;
    });
  }

  private assertFormSchema(schema: Record<string, unknown>): void {
    const fields = schema.fields;
    if (!Array.isArray(fields)) {
      throw new BadRequestException('FORM_SCHEMA_FIELDS_REQUIRED');
    }
    for (const field of fields) {
      if (
        typeof field !== 'object' ||
        field === null ||
        typeof (field as { key?: unknown }).key !== 'string' ||
        typeof (field as { required?: unknown }).required !== 'boolean'
      ) {
        throw new BadRequestException('FORM_SCHEMA_FIELD_INVALID');
      }
    }
  }

  async listPricing(): Promise<PricingConfig[]> {
    return this.transactional((manager) =>
      manager.getRepository(PricingConfig).find({ order: { version: 'DESC' } }),
    );
  }

  async upsertPricing(
    actor: AuthenticatedUser,
    dto: UpsertPricingDto,
  ): Promise<PricingConfig> {
    return this.adminTransaction(actor, async (manager) => {
      const repo = manager.getRepository(PricingConfig);
      const active = dto.active ?? true;
      if (active) {
        await this.deactivate(manager, PricingConfig, {
          service_type_id: dto.serviceTypeId,
          active: true,
        });
      }
      const row = repo.create({
        service_type_id: dto.serviceTypeId,
        version: await this.nextVersion(manager, PricingConfig, {
          service_type_id: dto.serviceTypeId,
        }),
        amount_minor: dto.amountMinor,
        currency: dto.currency,
        commission_bps: dto.commissionBps,
        provider_share_minor: dto.providerShareMinor ?? null,
        platform_share_minor: dto.platformShareMinor ?? null,
        active,
        effective_from: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : new Date(),
        validation_status: 'validated',
        schema_version: 1,
      });
      const saved = await repo.save(row);
      await this.auditUpsert(
        manager,
        actor,
        'pricing_config',
        saved.pricing_config_id,
        'catalog.pricing.upserted',
      );
      return saved;
    });
  }

  async listSla(): Promise<SlaPolicy[]> {
    return this.transactional((manager) =>
      manager.getRepository(SlaPolicy).find({ order: { version: 'DESC' } }),
    );
  }

  async upsertSla(
    actor: AuthenticatedUser,
    dto: UpsertSlaDto,
  ): Promise<SlaPolicy> {
    return this.adminTransaction(actor, async (manager) => {
      const repo = manager.getRepository(SlaPolicy);
      const priority = dto.priority ?? 'standard';
      const active = dto.active ?? true;
      if (active) {
        await this.deactivate(manager, SlaPolicy, {
          service_type_id: dto.serviceTypeId,
          priority,
          active: true,
        });
      }
      const row = repo.create({
        service_type_id: dto.serviceTypeId,
        priority,
        version: await this.nextVersion(manager, SlaPolicy, {
          service_type_id: dto.serviceTypeId,
          priority,
        }),
        acceptance_due_minutes: dto.acceptanceDueMinutes,
        first_response_due_minutes: dto.firstResponseDueMinutes,
        final_answer_due_minutes: dto.finalAnswerDueMinutes,
        patient_reply_due_minutes: dto.patientReplyDueMinutes,
        warning_minutes: dto.warningMinutes,
        active,
        effective_from: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : new Date(),
        validation_status: 'validated',
      });
      const saved = await repo.save(row);
      await this.auditUpsert(
        manager,
        actor,
        'sla_policy',
        saved.sla_policy_id,
        'catalog.sla.upserted',
      );
      return saved;
    });
  }

  async listPolicies(): Promise<ServicePolicy[]> {
    return this.transactional((manager) =>
      manager.getRepository(ServicePolicy).find({
        where: { domain: PHARMACIST_DOMAIN },
        order: { version: 'DESC' },
      }),
    );
  }

  async upsertPolicy(
    actor: AuthenticatedUser,
    dto: UpsertPolicyDto,
  ): Promise<ServicePolicy> {
    this.policies.validate(dto.key, dto.config);
    return this.adminTransaction(actor, async (manager) => {
      const repo = manager.getRepository(ServicePolicy);
      const active = dto.active ?? true;
      if (active) {
        await this.deactivate(manager, ServicePolicy, {
          domain: PHARMACIST_DOMAIN,
          key: dto.key,
          active: true,
        });
      }
      const row = repo.create({
        domain: PHARMACIST_DOMAIN,
        key: dto.key,
        version: await this.nextVersion(manager, ServicePolicy, {
          domain: PHARMACIST_DOMAIN,
          key: dto.key,
        }),
        config: dto.config,
        active,
        effective_from: dto.effectiveFrom
          ? new Date(dto.effectiveFrom)
          : new Date(),
        validation_status: 'validated',
        schema_version: 1,
      });
      const saved = await repo.save(row);
      await this.auditUpsert(
        manager,
        actor,
        'service_policy',
        saved.policy_id,
        'catalog.policy.upserted',
      );
      return saved;
    });
  }

  async setTaxonomyActive(
    actor: AuthenticatedUser,
    kind: 'topics' | 'intents' | 'service-types',
    id: string,
    active: boolean,
  ): Promise<{ id: string; active: boolean }> {
    return this.adminTransaction(actor, async (manager) => {
      const apply = async <T extends { active: boolean; key: string }>(
        entity: EntityTarget<T>,
        primary: Record<string, unknown>,
      ): Promise<void> => {
        const repo = manager.getRepository<T>(entity);
        const row = await repo.findOne({
          where: primary as FindOptionsWhere<T>,
        });
        if (!row) throw new NotFoundException('CATALOG_ITEM_NOT_FOUND');
        if (active) {
          await this.deactivate(manager, entity, {
            domain: PHARMACIST_DOMAIN,
            key: row.key,
            active: true,
          });
        }
        row.active = active;
        await repo.save(row);
      };
      if (kind === 'topics') {
        await apply(ServiceTopic, { topic_id: id });
      } else if (kind === 'intents') {
        await apply(ServiceIntent, { intent_id: id });
      } else {
        await apply(ServiceTypeConfig, { service_type_id: id });
      }
      await this.auditUpsert(
        manager,
        actor,
        `service_${kind.replace(/-/g, '_')}`,
        id,
        active ? 'catalog.activated' : 'catalog.deactivated',
      );
      return { id, active };
    });
  }
}
