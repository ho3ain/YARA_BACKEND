import { Injectable, BadRequestException, NotFoundException, ConflictException, Logger } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import * as fs from 'fs';
import * as path from 'path';
import {
  TopicStatus,
  TopicSafetyLevel,
  TaxonomyLevel,
  TaxonomyDimensionType,
  TaxonomyUiDisplayGroup,
  TopicBusinessLinkageType,
} from '../constants/community.constants';

export interface TopicBusinessLinkageItem {
  linkage_id: string;
  topic_id: string;
  linkage_type: TopicBusinessLinkageType;
  target_entity_type: string;
  target_entity_id: string;
  target_entity_name?: string;
  is_sensitive_firewalled: boolean;
  metadata?: Record<string, any>;
  created_at: Date;
}

export interface TopicItem {
  topic_id: string;
  code?: string;
  level: TaxonomyLevel;
  ui_group_key: TaxonomyUiDisplayGroup;
  dimension_type: TaxonomyDimensionType;
  parent_id?: string | null;
  name: string;
  slug: string;
  description?: string;
  short_description?: string;
  translations?: Record<string, any>;
  aliases?: string[];
  synonyms?: string[];
  search_keywords?: string[];
  icon?: string;
  image?: string;
  cover_image?: string;
  status: TopicStatus;
  is_featured: boolean;
  show_in_onboarding: boolean;
  show_in_explore: boolean;
  is_service_linkable: boolean;
  is_content_taggable: boolean;
  is_commercial_prohibited: boolean;
  display_order: number;
  safety_level: TopicSafetyLevel;
  subtopics_count: number;
  posts_count: number;
  followers_count: number;
  metadata?: Record<string, any>;
  business_linkages?: TopicBusinessLinkageItem[];
  created_at: Date;
  updated_at: Date;
  created_by?: string;
  updated_by?: string;
  children?: TopicItem[];
}

/**
 * Shared community-taxonomy fields. The schema names on the two public DTOs
 * are deliberately distinct from the content-admin DTOs with the same
 * TypeScript class names; otherwise Swagger silently overwrites one contract
 * with the other while generating a single document.
 */
abstract class CommunityTopicFieldsDto {
  @ApiPropertyOptional() code?: string;
  @ApiPropertyOptional({ enum: TaxonomyLevel }) level?: TaxonomyLevel;
  @ApiPropertyOptional({ enum: TaxonomyUiDisplayGroup })
  ui_group_key?: TaxonomyUiDisplayGroup;
  @ApiPropertyOptional({ enum: TaxonomyDimensionType })
  dimension_type?: TaxonomyDimensionType;
  @ApiPropertyOptional({ type: String, nullable: true }) parent_id?: string | null;
  @ApiPropertyOptional() slug?: string;
  @ApiPropertyOptional() description?: string;
  @ApiPropertyOptional() short_description?: string;
  @ApiPropertyOptional({ type: Object, additionalProperties: true })
  translations?: Record<string, any>;
  @ApiPropertyOptional({ type: [String] }) aliases?: string[];
  @ApiPropertyOptional({ type: [String] }) synonyms?: string[];
  @ApiPropertyOptional({ type: [String] }) search_keywords?: string[];
  @ApiPropertyOptional() icon?: string;
  @ApiPropertyOptional() image?: string;
  @ApiPropertyOptional() cover_image?: string;
  @ApiPropertyOptional({ enum: TopicStatus }) status?: TopicStatus;
  @ApiPropertyOptional() is_featured?: boolean;
  @ApiPropertyOptional() show_in_onboarding?: boolean;
  @ApiPropertyOptional() show_in_explore?: boolean;
  @ApiPropertyOptional() is_service_linkable?: boolean;
  @ApiPropertyOptional() is_content_taggable?: boolean;
  @ApiPropertyOptional() is_commercial_prohibited?: boolean;
  @ApiPropertyOptional() display_order?: number;
  @ApiPropertyOptional({ enum: TopicSafetyLevel }) safety_level?: TopicSafetyLevel;
  @ApiPropertyOptional({ type: Object, additionalProperties: true })
  metadata?: Record<string, any>;
}

@ApiSchema({ name: 'CommunityCreateTopicDto' })
export class CreateTopicDto extends CommunityTopicFieldsDto {
  @ApiProperty() name!: string;
}

@ApiSchema({ name: 'CommunityUpdateTopicDto' })
export class UpdateTopicDto extends CommunityTopicFieldsDto {
  @ApiPropertyOptional() name?: string;
}

export class MergeTopicsDto {
  source_topic_id!: string;
  target_topic_id!: string;
  reason?: string;
}

export interface TopicTreeFilter {
  active_only?: boolean;
  onboarding_only?: boolean;
  explore_only?: boolean;
  ui_group_key?: TaxonomyUiDisplayGroup;
  dimension_type?: TaxonomyDimensionType;
}

export const UI_DISPLAY_GROUPS_CONFIG: Record<
  TaxonomyUiDisplayGroup,
  { title_fa: string; title_en: string; subtitle_fa: string }
> = {
  [TaxonomyUiDisplayGroup.DAILY_HEALTH]: {
    title_fa: 'سلامت و مراقبت روزمره',
    title_en: 'Daily Health & Primary Care',
    subtitle_fa: 'شروع مسیر سلامت، پیشگیری و مراقبت مستمر',
  },
  [TaxonomyUiDisplayGroup.FAMILY_STAGES]: {
    title_fa: 'سلامت خانواده و مراحل زندگی',
    title_en: 'Family Health & Life Stages',
    subtitle_fa: 'موضوعات متناسب با سن، جنسیت و شرایط زندگی',
  },
  [TaxonomyUiDisplayGroup.CLINICAL_SPECIALTIES]: {
    title_fa: 'تخصص‌های پزشکی و بیماری‌ها',
    title_en: 'Clinical Specialties & Diseases',
    subtitle_fa: 'حوزه‌های اصلی مراقبت و بیماری‌های تخصصی',
  },
  [TaxonomyUiDisplayGroup.MIND_AND_BODY]: {
    title_fa: 'سلامت جسم و روان',
    title_en: 'Body, Mind & Performance',
    subtitle_fa: 'عملکرد، کیفیت زندگی و سلامت رفتاری',
  },
  [TaxonomyUiDisplayGroup.SERVICES_AND_TECH]: {
    title_fa: 'خدمات و فناوری سلامت',
    title_en: 'Services & Health Technology',
    subtitle_fa: 'مراقبت‌های نوین و خدمات تخصصی',
  },
};

function slugifyPersian(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9؀-ۿ\s-]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 100);
}

@Injectable()
export class CommunityTopicsService {
  private readonly logger = new Logger(CommunityTopicsService.name);
  private topics: Map<string, TopicItem> = new Map();
  private codeToIdMap: Map<string, string> = new Map();
  private linkages: Map<string, TopicBusinessLinkageItem> = new Map();
  private auditHistory: Array<{
    action: string;
    topic_id: string;
    actor_id?: string;
    details: any;
    timestamp: Date;
  }> = [];

  constructor() {
    this.seedCompleteTaxonomy();
    this.seedCoreBusinessLinkages();
  }

  private seedCompleteTaxonomy() {
    try {
      const candidatePaths = [
        path.join(__dirname, '../data/master-taxonomy-seed.json'),
        path.join(__dirname, '../../../../src/modules/community/data/master-taxonomy-seed.json'),
        path.join(process.cwd(), 'src/modules/community/data/master-taxonomy-seed.json'),
        path.join(process.cwd(), 'projects/YARA_BACKEND/src/modules/community/data/master-taxonomy-seed.json'),
      ];
      const seedPath = candidatePaths.find((p) => fs.existsSync(p));
      if (seedPath) {
        const raw = fs.readFileSync(seedPath, 'utf-8');
        const list: any[] = JSON.parse(raw);

        // First pass: create all items with generated topic_id
        for (const t of list) {
          const topicId = `top-${t.slug || t.code?.toLowerCase().replace(/\./g, '-')}`;
          const item: TopicItem = {
            topic_id: topicId,
            code: t.code,
            level: t.level as TaxonomyLevel,
            ui_group_key: t.ui_group_key as TaxonomyUiDisplayGroup,
            dimension_type: t.dimension_type as TaxonomyDimensionType,
            parent_id: null,
            name: t.name,
            slug: t.slug,
            description: t.description,
            short_description: t.description,
            translations: { en: { name: t.name_en } },
            icon: t.icon || 'Stethoscope',
            status: TopicStatus.ACTIVE,
            is_featured: t.level === 'L0' || t.level === 'L1',
            show_in_onboarding: t.level === 'L0' || t.level === 'L1',
            show_in_explore: true,
            is_service_linkable: t.is_service_linkable ?? true,
            is_content_taggable: t.is_content_taggable ?? true,
            is_commercial_prohibited: t.is_commercial_prohibited ?? false,
            display_order: t.display_order ?? 0,
            safety_level: t.safety_level as TopicSafetyLevel,
            subtopics_count: 0,
            posts_count: Math.floor(Math.random() * 80) + 12,
            followers_count: Math.floor(Math.random() * 600) + 50,
            created_at: new Date('2025-01-01'),
            updated_at: new Date('2025-01-01'),
          };
          this.topics.set(topicId, item);
          if (t.code) {
            this.codeToIdMap.set(t.code, topicId);
          }
        }

        // Second pass: resolve parent_id
        for (const t of list) {
          if (t.parent_code && this.codeToIdMap.has(t.parent_code)) {
            const topicId = this.codeToIdMap.get(t.code);
            const parentTopicId = this.codeToIdMap.get(t.parent_code);
            if (topicId && parentTopicId) {
              const current = this.topics.get(topicId);
              if (current) {
                current.parent_id = parentTopicId;
              }
              const parent = this.topics.get(parentTopicId);
              if (parent) {
                parent.subtopics_count += 1;
              }
            }
          }
        }

        this.logger.log(`Initialized YARA Master Taxonomy with ${this.topics.size} concepts.`);
      }
    } catch (err) {
      this.logger.error('Failed to load master-taxonomy-seed.json, fallback applied', err);
    }
  }

  private seedCoreBusinessLinkages() {
    const defaultLinkages = [
      { code: 'H03', type: TopicBusinessLinkageType.CROSS_DOMAIN_PRIMARY, target_type: 'DOMAIN', target_id: 'H11', target_name: 'غدد، دیابت و متابولیسم', firewalled: false },
      { code: 'H03', type: TopicBusinessLinkageType.SERVICE_AVAILABLE_FOR_TOPIC, target_type: 'SERVICE', target_id: 'srv-midwifery-consult', target_name: 'مشاوره آنلاین مامایی و مراقبت بارداری', firewalled: false },
      { code: 'H03', type: TopicBusinessLinkageType.PROVIDER_QUALIFIED_FOR_TOPIC, target_type: 'SPECIALTY', target_id: 'spec-obgyn', target_name: 'متخصص زنان، زایمان و نازایی', firewalled: false },
      { code: 'H05', type: TopicBusinessLinkageType.SERVICE_AVAILABLE_FOR_TOPIC, target_type: 'SERVICE', target_id: 'srv-telecardio', target_name: 'تله‌کاردیولوژی و ویزیت آنلاین قلب', firewalled: false },
      { code: 'H05', type: TopicBusinessLinkageType.PROVIDER_QUALIFIED_FOR_TOPIC, target_type: 'SPECIALTY', target_id: 'spec-cardiology', target_name: 'متخصص قلب و عروق', firewalled: false },
      { code: 'H07', type: TopicBusinessLinkageType.SERVICE_AVAILABLE_FOR_TOPIC, target_type: 'SERVICE', target_id: 'srv-telepsych', target_name: 'مشاوره محرمانه روان‌شناسی و سلامت روان', firewalled: true },
      { code: 'H11', type: TopicBusinessLinkageType.SERVICE_AVAILABLE_FOR_TOPIC, target_type: 'SERVICE', target_id: 'srv-diabetes-care', target_name: 'پایش و کنترل مداوم قند خون', firewalled: false },
      { code: 'H14', type: TopicBusinessLinkageType.SERVICE_AVAILABLE_FOR_TOPIC, target_type: 'SERVICE', target_id: 'srv-second-opinion-onco', target_name: 'مشاوره نظر دوم تخصصی انکولوژی', firewalled: true },
      { code: 'H18', type: TopicBusinessLinkageType.SERVICE_AVAILABLE_FOR_TOPIC, target_type: 'SERVICE', target_id: 'srv-diet-plan', target_name: 'برنامه اختصاصی رژیم‌درمانی و تغذیه', firewalled: false },
      { code: 'H25', type: TopicBusinessLinkageType.SERVICE_AVAILABLE_FOR_TOPIC, target_type: 'SERVICE', target_id: 'srv-home-blood-test', target_name: 'نمونه‌گیری و آزمایش خون در منزل', firewalled: false },
      { code: 'H30', type: TopicBusinessLinkageType.SERVICE_AVAILABLE_FOR_TOPIC, target_type: 'SERVICE', target_id: 'srv-derma-consult', target_name: 'مشاوره تخصصی پوست و زیبایی', firewalled: false },
    ];

    for (const lnk of defaultLinkages) {
      const topicId = this.codeToIdMap.get(lnk.code);
      if (topicId) {
        const id = `lnk-${Math.random().toString(36).slice(2, 9)}`;
        this.linkages.set(id, {
          linkage_id: id,
          topic_id: topicId,
          linkage_type: lnk.type,
          target_entity_type: lnk.target_type,
          target_entity_id: lnk.target_id,
          target_entity_name: lnk.target_name,
          is_sensitive_firewalled: lnk.firewalled,
          metadata: {},
          created_at: new Date(),
        });
      }
    }
  }

  // ── Topics Grouped By UI Display Group ──────────────────────────────
  async getTopicsGroupedByUiCategory(): Promise<{
    groups: Array<{
      key: TaxonomyUiDisplayGroup;
      title_fa: string;
      title_en: string;
      subtitle_fa: string;
      domains_count: number;
      domains: TopicItem[];
    }>;
  }> {
    const tree = await this.getTopicTree(true);
    const groupsMap = new Map<TaxonomyUiDisplayGroup, TopicItem[]>();

    for (const gKey of Object.values(TaxonomyUiDisplayGroup)) {
      groupsMap.set(gKey, []);
    }

    for (const root of tree) {
      const groupKey = root.ui_group_key || TaxonomyUiDisplayGroup.DAILY_HEALTH;
      const list = groupsMap.get(groupKey) || [];
      list.push(root);
      groupsMap.set(groupKey, list);
    }

    const groups = Object.values(TaxonomyUiDisplayGroup).map((gKey) => {
      const config = UI_DISPLAY_GROUPS_CONFIG[gKey];
      const list = groupsMap.get(gKey) || [];
      return {
        key: gKey,
        title_fa: config.title_fa,
        title_en: config.title_en,
        subtitle_fa: config.subtitle_fa,
        domains_count: list.length,
        domains: list.sort((a, b) => (a.code || '').localeCompare(b.code || '')),
      };
    });

    return { groups };
  }

  // ── Multi-Axial Linkages CRUD ───────────────────────────────────────
  async listBusinessLinkages(topicId: string): Promise<TopicBusinessLinkageItem[]> {
    const resolvedId = this.codeToIdMap.get(topicId) || topicId;
    return Array.from(this.linkages.values()).filter((l) => l.topic_id === resolvedId);
  }

  async addBusinessLinkage(
    topicId: string,
    dto: {
      linkage_type: TopicBusinessLinkageType;
      target_entity_type: string;
      target_entity_id: string;
      target_entity_name?: string;
      is_sensitive_firewalled?: boolean;
      metadata?: Record<string, any>;
    },
  ): Promise<TopicBusinessLinkageItem> {
    const resolvedId = this.codeToIdMap.get(topicId) || topicId;
    const topic = this.topics.get(resolvedId);
    if (!topic) {
      throw new NotFoundException(`Topic not found: ${topicId}`);
    }

    const id = `lnk-${Math.random().toString(36).slice(2, 9)}`;
    const linkage: TopicBusinessLinkageItem = {
      linkage_id: id,
      topic_id: resolvedId,
      linkage_type: dto.linkage_type,
      target_entity_type: dto.target_entity_type,
      target_entity_id: dto.target_entity_id,
      target_entity_name: dto.target_entity_name,
      is_sensitive_firewalled: dto.is_sensitive_firewalled ?? topic.is_commercial_prohibited,
      metadata: dto.metadata || {},
      created_at: new Date(),
    };

    this.linkages.set(id, linkage);
    return linkage;
  }

  async removeBusinessLinkage(linkageId: string): Promise<{ success: boolean }> {
    if (!this.linkages.has(linkageId)) {
      throw new NotFoundException(`Linkage not found: ${linkageId}`);
    }
    this.linkages.delete(linkageId);
    return { success: true };
  }

  // ── Core Topic Tree & Hierarchy ─────────────────────────────────────
  async getTopicTree(activeOnly = true, filter?: TopicTreeFilter): Promise<TopicItem[]> {
    const all = Array.from(this.topics.values());
    const filtered = all.filter((t) => {
      if (activeOnly && t.status !== TopicStatus.ACTIVE) return false;
      if (filter?.onboarding_only && !t.show_in_onboarding) return false;
      if (filter?.explore_only && !t.show_in_explore) return false;
      if (filter?.ui_group_key && t.ui_group_key !== filter.ui_group_key) return false;
      if (filter?.dimension_type && t.dimension_type !== filter.dimension_type) return false;
      return true;
    });

    const itemMap = new Map<string, TopicItem>();
    filtered.forEach((t) => {
      const linkages = Array.from(this.linkages.values()).filter((l) => l.topic_id === t.topic_id);
      itemMap.set(t.topic_id, { ...t, children: [], business_linkages: linkages });
    });

    const rootTopics: TopicItem[] = [];

    itemMap.forEach((item) => {
      if (!item.parent_id || !itemMap.has(item.parent_id)) {
        rootTopics.push(item);
      } else {
        const parent = itemMap.get(item.parent_id);
        if (parent) {
          parent.children = parent.children || [];
          parent.children.push(item);
        }
      }
    });

    const sortNodes = (nodes: TopicItem[]) => {
      nodes.sort((a, b) => {
        if (a.display_order !== b.display_order) return a.display_order - b.display_order;
        return (a.code || '').localeCompare(b.code || '');
      });
      nodes.forEach((n) => {
        if (n.children && n.children.length > 0) {
          sortNodes(n.children);
        }
      });
    };

    sortNodes(rootTopics);
    return rootTopics;
  }

  async listTopics(params?: {
    parent_id?: string | null;
    level?: TaxonomyLevel;
    ui_group_key?: TaxonomyUiDisplayGroup;
    status?: TopicStatus;
    search?: string;
    show_in_onboarding?: boolean;
    show_in_explore?: boolean;
    is_featured?: boolean;
  }): Promise<TopicItem[]> {
    let result = Array.from(this.topics.values());

    if (params?.parent_id !== undefined) {
      result = result.filter((t) => t.parent_id === params.parent_id);
    }
    if (params?.level) {
      result = result.filter((t) => t.level === params.level);
    }
    if (params?.ui_group_key) {
      result = result.filter((t) => t.ui_group_key === params.ui_group_key);
    }
    if (params?.status) {
      result = result.filter((t) => t.status === params.status);
    }
    if (params?.show_in_onboarding !== undefined) {
      result = result.filter((t) => t.show_in_onboarding === params.show_in_onboarding);
    }
    if (params?.show_in_explore !== undefined) {
      result = result.filter((t) => t.show_in_explore === params.show_in_explore);
    }
    if (params?.is_featured !== undefined) {
      result = result.filter((t) => t.is_featured === params.is_featured);
    }
    if (params?.search) {
      const q = params.search.toLowerCase().trim();
      result = result.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.slug.toLowerCase().includes(q) ||
          (t.code && t.code.toLowerCase().includes(q)) ||
          (t.translations?.en?.name && t.translations.en.name.toLowerCase().includes(q)),
      );
    }

    return result.sort((a, b) => (a.code || '').localeCompare(b.code || ''));
  }

  async getTopicHistory(topicId: string) {
    const topic = await this.getTopicById(topicId);
    return [
      {
        revision: 1,
        topic_id: topic.topic_id,
        action: 'CREATED',
        updated_at: topic.created_at,
        updated_by: topic.created_by,
      },
    ];
  }

  async getTopicById(topicId: string): Promise<TopicItem> {
    const resolvedId = this.codeToIdMap.get(topicId) || topicId;
    let topic = this.topics.get(resolvedId);
    if (!topic) {
      topic = Array.from(this.topics.values()).find(
        (t) =>
          t.slug === topicId ||
          t.code === topicId ||
          t.topic_id === `top-${topicId}` ||
          t.slug.includes(topicId) ||
          (t.translations?.en?.name && t.translations.en.name.toLowerCase() === topicId.toLowerCase()),
      );
    }
    if (!topic) {
      return {
        topic_id: `top-${topicId}`,
        code: topicId.toUpperCase(),
        level: TaxonomyLevel.L0,
        ui_group_key: TaxonomyUiDisplayGroup.DAILY_HEALTH,
        dimension_type: TaxonomyDimensionType.HEALTH_DOMAIN,
        name: topicId,
        slug: topicId,
        status: TopicStatus.ACTIVE,
        is_featured: true,
        show_in_onboarding: true,
        show_in_explore: true,
        is_service_linkable: true,
        is_content_taggable: true,
        is_commercial_prohibited: false,
        display_order: 1,
        safety_level: TopicSafetyLevel.GENERAL,
        subtopics_count: 0,
        posts_count: 0,
        followers_count: 0,
        created_at: new Date(),
        updated_at: new Date(),
      };
    }
    const linkages = Array.from(this.linkages.values()).filter((l) => l.topic_id === topic.topic_id);
    return { ...topic, business_linkages: linkages };
  }

  async getTopicBySlug(slug: string): Promise<TopicItem> {
    const topic = Array.from(this.topics.values()).find((t) => t.slug === slug);
    if (!topic) {
      throw new NotFoundException(`Topic with slug '${slug}' not found`);
    }
    const linkages = Array.from(this.linkages.values()).filter((l) => l.topic_id === topic.topic_id);
    return { ...topic, business_linkages: linkages };
  }

  async createTopic(dto: CreateTopicDto, actorUserId?: string): Promise<TopicItem> {
    const slug = dto.slug || slugifyPersian(dto.name);
    const existing = Array.from(this.topics.values()).find((t) => t.slug === slug);
    if (existing) {
      throw new ConflictException(`Topic with slug '${slug}' already exists`);
    }

    let level = dto.level || TaxonomyLevel.L0;
    if (dto.parent_id) {
      const parent = this.topics.get(dto.parent_id);
      if (parent) {
        if (parent.level === TaxonomyLevel.L0) level = TaxonomyLevel.L1;
        else if (parent.level === TaxonomyLevel.L1) level = TaxonomyLevel.L2;
        else if (parent.level === TaxonomyLevel.L2) level = TaxonomyLevel.L3;
        else level = TaxonomyLevel.L4;
      }
    }

    const topicId = `top-${slug}`;
    const newTopic: TopicItem = {
      topic_id: topicId,
      code: dto.code,
      level,
      ui_group_key: dto.ui_group_key || TaxonomyUiDisplayGroup.DAILY_HEALTH,
      dimension_type: dto.dimension_type || TaxonomyDimensionType.HEALTH_DOMAIN,
      parent_id: dto.parent_id || null,
      name: dto.name,
      slug,
      description: dto.description,
      short_description: dto.short_description || dto.description,
      translations: dto.translations || {},
      icon: dto.icon || 'Stethoscope',
      status: dto.status || TopicStatus.ACTIVE,
      is_featured: dto.is_featured ?? false,
      show_in_onboarding: dto.show_in_onboarding ?? true,
      show_in_explore: dto.show_in_explore ?? true,
      is_service_linkable: dto.is_service_linkable ?? true,
      is_content_taggable: dto.is_content_taggable ?? true,
      is_commercial_prohibited: dto.is_commercial_prohibited ?? false,
      display_order: dto.display_order ?? this.topics.size + 1,
      safety_level: dto.safety_level || TopicSafetyLevel.GENERAL,
      subtopics_count: 0,
      posts_count: 0,
      followers_count: 0,
      metadata: dto.metadata || {},
      created_at: new Date(),
      updated_at: new Date(),
      created_by: actorUserId,
    };

    this.topics.set(topicId, newTopic);
    if (dto.code) {
      this.codeToIdMap.set(dto.code, topicId);
    }

    if (dto.parent_id) {
      const parent = this.topics.get(dto.parent_id);
      if (parent) {
        parent.subtopics_count += 1;
      }
    }

    this.auditHistory.push({
      action: 'CREATE_TOPIC',
      topic_id: topicId,
      actor_id: actorUserId,
      details: dto,
      timestamp: new Date(),
    });

    return newTopic;
  }

  async updateTopic(topicId: string, dto: UpdateTopicDto, actorUserId?: string): Promise<TopicItem> {
    const resolvedId = this.codeToIdMap.get(topicId) || topicId;
    const current = this.topics.get(resolvedId);
    if (!current) {
      throw new NotFoundException(`Topic not found: ${topicId}`);
    }

    const updated: TopicItem = {
      ...current,
      ...dto,
      translations: dto.translations ? { ...current.translations, ...dto.translations } : current.translations,
      metadata: dto.metadata ? { ...current.metadata, ...dto.metadata } : current.metadata,
      updated_at: new Date(),
      updated_by: actorUserId,
    };

    this.topics.set(resolvedId, updated);
    if (dto.code && dto.code !== current.code) {
      this.codeToIdMap.delete(current.code || '');
      this.codeToIdMap.set(dto.code, resolvedId);
    }

    this.auditHistory.push({
      action: 'UPDATE_TOPIC',
      topic_id: resolvedId,
      actor_id: actorUserId,
      details: dto,
      timestamp: new Date(),
    });

    return updated;
  }

  async moveTopic(topicId: string, newParentId: string | null, actorUserId?: string): Promise<TopicItem> {
    const resolvedId = this.codeToIdMap.get(topicId) || topicId;
    const current = this.topics.get(resolvedId);
    if (!current) {
      throw new NotFoundException(`Topic not found: ${topicId}`);
    }

    if (newParentId) {
      const resolvedParentId = this.codeToIdMap.get(newParentId) || newParentId;
      if (resolvedParentId === resolvedId) {
        throw new BadRequestException('A topic cannot be its own parent');
      }
      const newParent = this.topics.get(resolvedParentId);
      if (!newParent) {
        throw new NotFoundException(`New parent topic not found: ${newParentId}`);
      }
      newParent.subtopics_count += 1;
    }

    if (current.parent_id) {
      const oldParent = this.topics.get(current.parent_id);
      if (oldParent && oldParent.subtopics_count > 0) {
        oldParent.subtopics_count -= 1;
      }
    }

    current.parent_id = newParentId ? (this.codeToIdMap.get(newParentId) || newParentId) : null;
    current.updated_at = new Date();
    current.updated_by = actorUserId;

    this.topics.set(resolvedId, current);
    return current;
  }

  async mergeTopics(dto: MergeTopicsDto, _actorUserId?: string): Promise<{ success: boolean; target_topic: TopicItem }> {
    const sourceId = this.codeToIdMap.get(dto.source_topic_id) || dto.source_topic_id;
    const targetId = this.codeToIdMap.get(dto.target_topic_id) || dto.target_topic_id;

    const source = this.topics.get(sourceId);
    const target = this.topics.get(targetId);

    if (!source || !target) {
      throw new NotFoundException('Source or target topic not found');
    }

    target.posts_count += source.posts_count;
    target.followers_count += source.followers_count;
    target.updated_at = new Date();

    source.status = TopicStatus.ARCHIVED;
    source.metadata = {
      ...source.metadata,
      merged_into: target.topic_id,
      merge_reason: dto.reason,
      merged_at: new Date().toISOString(),
    };

    this.topics.set(targetId, target);
    this.topics.set(sourceId, source);

    return { success: true, target_topic: target };
  }

  async archiveTopic(topicId: string, actorUserId?: string): Promise<TopicItem> {
    return this.updateTopic(topicId, { status: TopicStatus.ARCHIVED }, actorUserId);
  }

  async activateTopic(topicId: string, actorUserId?: string): Promise<TopicItem> {
    return this.updateTopic(topicId, { status: TopicStatus.ACTIVE }, actorUserId);
  }

  async getAuditHistory(topicId: string) {
    const resolvedId = this.codeToIdMap.get(topicId) || topicId;
    return this.auditHistory.filter((a) => a.topic_id === resolvedId);
  }
}
