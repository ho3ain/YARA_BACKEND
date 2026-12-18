import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  InterventionEntity,
  ServiceDeliveryModeEntity,
  ServiceInterventionEntity,
  ServiceTopicLinkageEntity,
  ServiceTypeConfig,
} from '../entities/service-catalog.entity';
import {
  LinkServiceInterventionDto,
  LinkServiceTopicDto,
  UpsertInterventionDto,
  UpsertServiceDeliveryModeDto,
} from '../dto/ecosystem-admin.dto';

@Injectable()
export class EcosystemAdminService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // ── 1. Clinical Interventions CRUD ───────────────────────────────────
  async listInterventions(): Promise<InterventionEntity[]> {
    return this.dataSource.getRepository(InterventionEntity).find({
      order: { category: 'ASC', name_fa: 'ASC' },
    });
  }

  async upsertIntervention(dto: UpsertInterventionDto): Promise<InterventionEntity> {
    const repo = this.dataSource.getRepository(InterventionEntity);
    let entity = await repo.findOne({ where: { code: dto.code } });
    if (!entity) {
      entity = repo.create({ code: dto.code });
    }
    entity.name_fa = dto.name_fa;
    entity.name_en = dto.name_en;
    entity.category = dto.category;
    entity.description = dto.description || null;
    entity.clinical_guideline_ref = dto.clinical_guideline_ref || null;
    entity.authorized_profession_codes = dto.authorized_profession_codes || [];
    entity.required_qualifications = dto.required_qualifications || [];
    entity.is_active = dto.is_active ?? true;

    return repo.save(entity);
  }

  // ── 2. Service-to-Intervention Linkage ───────────────────────────────
  async linkServiceIntervention(dto: LinkServiceInterventionDto): Promise<ServiceInterventionEntity> {
    const serviceType = await this.dataSource
      .getRepository(ServiceTypeConfig)
      .findOne({ where: { service_type_id: dto.service_type_id } });
    if (!serviceType) {
      throw new NotFoundException(`SERVICE_TYPE_NOT_FOUND: ${dto.service_type_id}`);
    }

    const intervention = await this.dataSource
      .getRepository(InterventionEntity)
      .findOne({ where: { intervention_id: dto.intervention_id } });
    if (!intervention) {
      throw new NotFoundException(`INTERVENTION_NOT_FOUND: ${dto.intervention_id}`);
    }

    const repo = this.dataSource.getRepository(ServiceInterventionEntity);
    let link = await repo.findOne({
      where: {
        service_type_id: dto.service_type_id,
        intervention_id: dto.intervention_id,
      },
    });

    if (!link) {
      link = repo.create({
        service_type_id: dto.service_type_id,
        intervention_id: dto.intervention_id,
      });
    }

    link.is_mandatory = dto.is_mandatory ?? true;
    link.execution_order = dto.execution_order ?? 1;
    link.notes = dto.notes || null;

    return repo.save(link);
  }

  async unlinkServiceIntervention(serviceTypeId: string, interventionId: string): Promise<{ deleted: boolean }> {
    const result = await this.dataSource
      .getRepository(ServiceInterventionEntity)
      .delete({ service_type_id: serviceTypeId, intervention_id: interventionId });
    return { deleted: (result.affected ?? 0) > 0 };
  }

  async listServiceInterventions(serviceTypeId: string) {
    const qb = this.dataSource
      .getRepository(ServiceInterventionEntity)
      .createQueryBuilder('si')
      .innerJoinAndSelect(InterventionEntity, 'i', 'si.intervention_id = i.intervention_id')
      .where('si.service_type_id = :serviceTypeId', { serviceTypeId })
      .orderBy('si.execution_order', 'ASC');

    const rows = await qb.getRawMany();
    return rows.map((r) => ({
      link_id: r.si_link_id,
      service_type_id: r.si_service_type_id,
      intervention_id: r.si_intervention_id,
      is_mandatory: r.si_is_mandatory,
      execution_order: r.si_execution_order,
      notes: r.si_notes,
      intervention: {
        code: r.i_code,
        name_fa: r.i_name_fa,
        name_en: r.i_name_en,
        category: r.i_category,
        authorized_profession_codes: r.i_authorized_profession_codes,
        required_qualifications: r.i_required_qualifications,
      },
    }));
  }

  // ── 3. Orthogonal Delivery Modes (Channel x Setting x Execution) ─────
  async upsertServiceDeliveryMode(dto: UpsertServiceDeliveryModeDto): Promise<ServiceDeliveryModeEntity> {
    const repo = this.dataSource.getRepository(ServiceDeliveryModeEntity);
    let mode = await repo.findOne({
      where: {
        service_type_id: dto.service_type_id,
        interaction_channel: dto.interaction_channel,
        care_setting: dto.care_setting,
        execution_model: dto.execution_model || 'EXEC-DIRECT',
      },
    });

    if (!mode) {
      mode = repo.create({
        service_type_id: dto.service_type_id,
        interaction_channel: dto.interaction_channel,
        care_setting: dto.care_setting,
        execution_model: dto.execution_model || 'EXEC-DIRECT',
      });
    }

    mode.min_notice_minutes = dto.min_notice_minutes ?? 0;
    mode.max_duration_minutes = dto.max_duration_minutes ?? 30;
    mode.requires_address = dto.requires_address ?? false;
    mode.is_active = dto.is_active ?? true;

    return repo.save(mode);
  }

  async listServiceDeliveryModes(serviceTypeId: string): Promise<ServiceDeliveryModeEntity[]> {
    return this.dataSource.getRepository(ServiceDeliveryModeEntity).find({
      where: { service_type_id: serviceTypeId, is_active: true },
    });
  }

  // ── 4. Service-to-Topic Linkages (H01-H30) ───────────────────────────
  async linkServiceTopic(dto: LinkServiceTopicDto): Promise<ServiceTopicLinkageEntity> {
    const repo = this.dataSource.getRepository(ServiceTopicLinkageEntity);
    let link = await repo.findOne({
      where: {
        service_type_id: dto.service_type_id,
        topic_code: dto.topic_code,
      },
    });

    if (!link) {
      link = repo.create({
        service_type_id: dto.service_type_id,
        topic_code: dto.topic_code,
      });
    }

    link.relevance_weight = dto.relevance_weight ?? 100;
    link.is_primary = dto.is_primary ?? true;
    link.is_commercial_prohibited = dto.is_commercial_prohibited ?? false;
    link.clinical_indication = dto.clinical_indication || null;

    return repo.save(link);
  }

  async unlinkServiceTopic(serviceTypeId: string, topicCode: string): Promise<{ deleted: boolean }> {
    const result = await this.dataSource
      .getRepository(ServiceTopicLinkageEntity)
      .delete({ service_type_id: serviceTypeId, topic_code: topicCode });
    return { deleted: (result.affected ?? 0) > 0 };
  }

  async listServiceTopics(serviceTypeId: string): Promise<ServiceTopicLinkageEntity[]> {
    return this.dataSource.getRepository(ServiceTopicLinkageEntity).find({
      where: { service_type_id: serviceTypeId },
      order: { is_primary: 'DESC', relevance_weight: 'DESC' },
    });
  }

  // ── 5. Full Service Ecosystem Summary ─────────────────────────────────
  async getServiceFullEcosystem(serviceTypeId: string) {
    const [interventions, deliveryModes, topicLinkages] = await Promise.all([
      this.listServiceInterventions(serviceTypeId),
      this.listServiceDeliveryModes(serviceTypeId),
      this.listServiceTopics(serviceTypeId),
    ]);

    return {
      service_type_id: serviceTypeId,
      interventions,
      delivery_modes: deliveryModes,
      topic_linkages: topicLinkages,
    };
  }
}
