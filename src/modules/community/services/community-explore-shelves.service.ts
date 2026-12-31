import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { ExploreShelfType, ShelfItemType } from '../constants/community.constants';

export interface ExploreShelfItemView {
  item_id: string;
  shelf_id: string;
  item_type: ShelfItemType;
  item_reference_id?: string;
  custom_title?: string;
  custom_subtitle?: string;
  custom_media_url?: string;
  custom_cta_label?: string;
  custom_cta_url?: string;
  display_order: number;
  is_active: boolean;
  resolved_data?: Record<string, any>;
}

export interface ExploreShelfView {
  shelf_id: string;
  code: string;
  title: string;
  subtitle?: string;
  translations?: Record<string, any>;
  shelf_type: ExploreShelfType;
  display_order: number;
  is_active: boolean;
  start_at?: string;
  end_at?: string;
  target_audience_rules?: Record<string, any>;
  query_config?: Record<string, any>;
  items: ExploreShelfItemView[];
  created_at: string;
}

export class CreateExploreShelfDto {
  code!: string;
  title!: string;
  subtitle?: string;
  translations?: Record<string, any>;
  shelf_type!: ExploreShelfType;
  display_order?: number;
  is_active?: boolean;
  start_at?: string;
  end_at?: string;
  target_audience_rules?: Record<string, any>;
  query_config?: Record<string, any>;
  items?: Array<{
    item_type: ShelfItemType;
    item_reference_id?: string;
    custom_title?: string;
    custom_subtitle?: string;
    custom_media_url?: string;
    custom_cta_label?: string;
    custom_cta_url?: string;
    display_order?: number;
  }>;
}

export class UpdateExploreShelfDto {
  title?: string;
  subtitle?: string;
  translations?: Record<string, any>;
  shelf_type?: ExploreShelfType;
  display_order?: number;
  is_active?: boolean;
  start_at?: string;
  end_at?: string;
  target_audience_rules?: Record<string, any>;
  query_config?: Record<string, any>;
}

@Injectable()
export class CommunityExploreShelvesService {
  // Process-local seed data is intentional for this contract pass. It is not a
  // durable admin repository and must not be described as surviving restarts;
  // persistent shelves require a separate schema/migration product decision.
  private shelves: Map<string, ExploreShelfView> = new Map();

  constructor() {
    this.seedDefaultShelves();
  }

  private seedDefaultShelves() {
    const defaultShelves: ExploreShelfView[] = [
      {
        shelf_id: 'shelf-01',
        code: 'featured_topics_carousel',
        title: 'موضوعات منتخب سلامت',
        subtitle: 'دسته‌بندی‌های پیشنهادی برای بررسی و پایش سلامت',
        translations: { en: { title: 'Featured Health Topics', subtitle: 'Curated topics to explore' } },
        shelf_type: ExploreShelfType.TOPIC_CAROUSEL,
        display_order: 1,
        is_active: true,
        query_config: { limit: 8, featured_only: true },
        items: [
          { item_id: 'si-1', shelf_id: 'shelf-01', item_type: ShelfItemType.TOPIC, item_reference_id: 'cardiology', custom_title: 'قلب و عروق', display_order: 1, is_active: true },
          { item_id: 'si-2', shelf_id: 'shelf-01', item_type: ShelfItemType.TOPIC, item_reference_id: 'nutrition', custom_title: 'تغذیه بالینی', display_order: 2, is_active: true },
          { item_id: 'si-3', shelf_id: 'shelf-01', item_type: ShelfItemType.TOPIC, item_reference_id: 'mental-health', custom_title: 'سلامت روان', display_order: 3, is_active: true },
          { item_id: 'si-4', shelf_id: 'shelf-01', item_type: ShelfItemType.TOPIC, item_reference_id: 'diabetes', custom_title: 'دیابت و غدد', display_order: 4, is_active: true },
        ],
        created_at: new Date('2026-01-01').toISOString(),
      },
      {
        shelf_id: 'shelf-02',
        code: 'peer_reviewed_spotlight',
        title: 'منتخب مقالات داوری‌شده علمی',
        subtitle: 'پاسخ‌ها و مقالات ارزیابی‌شده توسط پزشکان متخصص یارا',
        translations: { en: { title: 'Peer-Reviewed Spotlights', subtitle: 'Medically vetted articles' } },
        shelf_type: ExploreShelfType.SCIENTIFIC_REVIEWED_FEED,
        display_order: 2,
        is_active: true,
        query_config: { limit: 5, require_peer_review: true },
        items: [],
        created_at: new Date('2026-01-01').toISOString(),
      },
      {
        shelf_id: 'shelf-03',
        code: 'curated_health_collections',
        title: 'مجموعه‌های برگزیده سلامت',
        subtitle: 'پرونده‌های جامع در حوزه بیماری‌های مزمن و سبک زندگی',
        translations: { en: { title: 'Curated Health Collections', subtitle: 'In-depth health guides' } },
        shelf_type: ExploreShelfType.CURATED_COLLECTION,
        display_order: 3,
        is_active: true,
        query_config: { limit: 4 },
        items: [
          {
            item_id: 'si-5',
            shelf_id: 'shelf-03',
            item_type: ShelfItemType.COLLECTION,
            custom_title: 'پرونده جامع مدیریت فشار خون بالا',
            custom_subtitle: 'راهنمای عملی رژیم کم‌نمک، پایش روزانه و تداخلات دارویی',
            custom_media_url: 'https://images.unsplash.com/photo-1505751172876-fa1923c5c528?w=800',
            custom_cta_label: 'مطالعه پرونده',
            custom_cta_url: '/collections/hypertension-guide',
            display_order: 1,
            is_active: true,
          },
          {
            item_id: 'si-6',
            shelf_id: 'shelf-03',
            item_type: ShelfItemType.COLLECTION,
            custom_title: 'اصول خواب عمیق و کاهش اضطراب',
            custom_subtitle: 'بهداشت خواب بر اساس گایدلاین‌های بالینی نورولوژی',
            custom_media_url: 'https://images.unsplash.com/photo-1511295742362-92c96b124e52?w=800',
            custom_cta_label: 'مشاهده راهنما',
            custom_cta_url: '/collections/sleep-hygiene',
            display_order: 2,
            is_active: true,
          },
        ],
        created_at: new Date('2026-01-01').toISOString(),
      },
      {
        shelf_id: 'shelf-04',
        code: 'specialist_doctors_spotlight',
        title: 'پزشکان و متخصصان برتر',
        subtitle: 'متخصصان فعال در گفتگوها و مقالات بالینی',
        translations: { en: { title: 'Top Specialists', subtitle: 'Verified clinical contributors' } },
        shelf_type: ExploreShelfType.DOCTOR_SPOTLIGHT,
        display_order: 4,
        is_active: true,
        query_config: { limit: 6 },
        items: [],
        created_at: new Date('2026-01-01').toISOString(),
      },
    ];

    for (const s of defaultShelves) {
      this.shelves.set(s.shelf_id, s);
    }
  }

  // ── Public Layout Delivery for Mobile/Web ─────────────────────────
  async getExploreLayout(_userId?: string, _locale: string = 'fa'): Promise<{
    shelves: ExploreShelfView[];
  }> {
    const activeShelves = Array.from(this.shelves.values())
      .filter((s) => s.is_active)
      .sort((a, b) => a.display_order - b.display_order);

    return {
      shelves: activeShelves,
    };
  }

  // ── Admin Governance ───────────────────────────────────────────────
  async listAdminShelves(): Promise<ExploreShelfView[]> {
    return Array.from(this.shelves.values()).sort((a, b) => a.display_order - b.display_order);
  }

  async getShelfById(shelfId: string): Promise<ExploreShelfView> {
    const shelf = this.shelves.get(shelfId);
    if (!shelf) {
      throw new NotFoundException(`Explore shelf ${shelfId} not found`);
    }
    return shelf;
  }

  async createShelf(dto: CreateExploreShelfDto, _actorUserId?: string): Promise<ExploreShelfView> {
    if (!dto.code || !dto.title) {
      throw new BadRequestException('Shelf code and title are required');
    }

    const existing = Array.from(this.shelves.values()).find((s) => s.code === dto.code.trim());
    if (existing) {
      throw new BadRequestException(`Shelf code '${dto.code}' already exists`);
    }

    const shelfId = `shelf-${Date.now()}`;
    const items: ExploreShelfItemView[] = (dto.items || []).map((it, idx) => ({
      item_id: `si-${Date.now()}-${idx}`,
      shelf_id: shelfId,
      item_type: it.item_type || ShelfItemType.TOPIC,
      item_reference_id: it.item_reference_id,
      custom_title: it.custom_title,
      custom_subtitle: it.custom_subtitle,
      custom_media_url: it.custom_media_url,
      custom_cta_label: it.custom_cta_label,
      custom_cta_url: it.custom_cta_url,
      display_order: it.display_order ?? idx + 1,
      is_active: true,
    }));

    const newShelf: ExploreShelfView = {
      shelf_id: shelfId,
      code: dto.code.trim(),
      title: dto.title.trim(),
      subtitle: dto.subtitle?.trim(),
      translations: dto.translations || {},
      shelf_type: dto.shelf_type || ExploreShelfType.TOPIC_CAROUSEL,
      display_order: dto.display_order ?? this.shelves.size + 1,
      is_active: dto.is_active ?? true,
      start_at: dto.start_at,
      end_at: dto.end_at,
      target_audience_rules: dto.target_audience_rules || {},
      query_config: dto.query_config || {},
      items,
      created_at: new Date().toISOString(),
    };

    this.shelves.set(shelfId, newShelf);
    return newShelf;
  }

  async updateShelf(
    shelfId: string,
    dto: UpdateExploreShelfDto,
    _actorUserId?: string
  ): Promise<ExploreShelfView> {
    const shelf = await this.getShelfById(shelfId);

    if (dto.title !== undefined) shelf.title = dto.title.trim();
    if (dto.subtitle !== undefined) shelf.subtitle = dto.subtitle?.trim();
    if (dto.translations !== undefined) shelf.translations = dto.translations;
    if (dto.shelf_type !== undefined) shelf.shelf_type = dto.shelf_type;
    if (dto.display_order !== undefined) shelf.display_order = dto.display_order;
    if (dto.is_active !== undefined) shelf.is_active = dto.is_active;
    if (dto.start_at !== undefined) shelf.start_at = dto.start_at;
    if (dto.end_at !== undefined) shelf.end_at = dto.end_at;
    if (dto.target_audience_rules !== undefined) shelf.target_audience_rules = dto.target_audience_rules;
    if (dto.query_config !== undefined) shelf.query_config = dto.query_config;

    this.shelves.set(shelfId, shelf);
    return shelf;
  }

  async deleteShelf(shelfId: string, _actorUserId?: string): Promise<{ success: boolean }> {
    const shelf = await this.getShelfById(shelfId);
    this.shelves.delete(shelf.shelf_id);
    return { success: true };
  }

  async reorderShelves(shelfIds: string[], _actorUserId?: string): Promise<ExploreShelfView[]> {
    shelfIds.forEach((id, idx) => {
      const shelf = this.shelves.get(id);
      if (shelf) {
        shelf.display_order = idx + 1;
        this.shelves.set(id, shelf);
      }
    });

    return this.listAdminShelves();
  }

  async addShelfItem(
    shelfId: string,
    item: {
      item_type: ShelfItemType;
      item_reference_id?: string;
      custom_title?: string;
      custom_subtitle?: string;
      custom_media_url?: string;
      custom_cta_label?: string;
      custom_cta_url?: string;
      display_order?: number;
    }
  ): Promise<ExploreShelfView> {
    const shelf = await this.getShelfById(shelfId);
    const newItem: ExploreShelfItemView = {
      item_id: `si-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      shelf_id: shelfId,
      item_type: item.item_type || ShelfItemType.TOPIC,
      item_reference_id: item.item_reference_id,
      custom_title: item.custom_title,
      custom_subtitle: item.custom_subtitle,
      custom_media_url: item.custom_media_url,
      custom_cta_label: item.custom_cta_label,
      custom_cta_url: item.custom_cta_url,
      display_order: item.display_order ?? shelf.items.length + 1,
      is_active: true,
    };

    shelf.items.push(newItem);
    shelf.items.sort((a, b) => a.display_order - b.display_order);
    this.shelves.set(shelfId, shelf);
    return shelf;
  }

  async removeShelfItem(shelfId: string, itemId: string): Promise<ExploreShelfView> {
    const shelf = await this.getShelfById(shelfId);
    shelf.items = shelf.items.filter((it) => it.item_id !== itemId);
    this.shelves.set(shelfId, shelf);
    return shelf;
  }
}
