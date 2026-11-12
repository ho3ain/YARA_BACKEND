import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ProgressViewConfig } from '../entities/progress-view-config.entity';
import {
  CHART_CARD_RANGES,
  ProgressTimeRange,
  normalizeProgressTimeRange,
} from '../enums/progress-time-range.enum';
import {
  ProgressViewMode,
  normalizeProgressViewMode,
} from '../enums/progress-view-mode.enum';
import { UpdateProgressViewConfigDto } from '../dto/progress-view-config.dto';
import { ProgressSectionSetting } from '../utils/section-setting.types';

export interface ResolvedProgressView {
  view_mode: ProgressViewMode;
  time_range: ProgressTimeRange;
  custom_from: string | null;
  custom_to: string | null;
  /** Ordered, visible section ids for the current subject. */
  visible_sections: string[];
  /** All known section ids (used by Customize mode to list toggles). */
  hidden_sections: string[];
  section_settings: Record<string, ProgressSectionSetting>;
  /** Section ids known to be absent from the saved layout (dropped on read). */
  ignored_saved_ids: string[];
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * ProgressViewConfigService — persistence for the dashboard layout.
 *
 * The layout is *data*, not view state: tabs, hidden cards, ordering and the
 * per-card range are stored per (user, subject) and are re-read by the PDF
 * export so the report matches the screen. Reads never throw — a missing row
 * yields the default layout, because a broken preference must not blank out a
 * health dashboard.
 */
@Injectable()
export class ProgressViewConfigService {
  private readonly logger = new Logger(ProgressViewConfigService.name);

  constructor(
    @InjectRepository(ProgressViewConfig)
    private readonly repo: Repository<ProgressViewConfig>,
  ) {}

  async get(
    userId: string,
    patientId: string,
    knownSections: string[],
  ): Promise<ResolvedProgressView> {
    const stored = await this.load(userId, patientId);
    return this.resolve(stored, knownSections);
  }

  async update(
    userId: string,
    patientId: string,
    dto: UpdateProgressViewConfigDto,
    knownSections: string[],
  ): Promise<ResolvedProgressView> {
    const current = await this.load(userId, patientId);
    const merged: Partial<ProgressViewConfig> = {
      ...current,
      patient_id: patientId,
      user_id: userId,
    };

    const viewMode = normalizeProgressViewMode(dto.view_mode);
    if (viewMode) merged.view_mode = viewMode;

    const range = normalizeProgressTimeRange(dto.time_range);
    if (range) merged.time_range = range;

    if (dto.custom_from !== undefined) {
      merged.custom_from = this.dayOrNull(dto.custom_from);
    }
    if (dto.custom_to !== undefined) {
      merged.custom_to = this.dayOrNull(dto.custom_to);
    }

    if (Array.isArray(dto.hidden_sections)) {
      merged.hidden_sections = this.onlyKnown(
        dto.hidden_sections,
        knownSections,
      );
    }
    if (Array.isArray(dto.section_order)) {
      // Ordering may legitimately hide sections in the future, so the order
      // list is kept as-is (deduped, strings only) and intersected at read.
      merged.section_order = [
        ...new Set(
          dto.section_order.filter(
            (id): id is string => typeof id === 'string' && id.length <= 120,
          ),
        ),
      ];
    }
    if (dto.section_settings && typeof dto.section_settings === 'object') {
      merged.section_settings = this.sanitizeSectionSettings(
        dto.section_settings,
        knownSections,
      );
    }

    if (
      merged.custom_from &&
      merged.custom_to &&
      merged.custom_to < merged.custom_from
    ) {
      merged.custom_to = null;
    }

    const saved = await this.repo.save(
      this.repo.create(merged as ProgressViewConfig),
    );
    return this.resolve(saved, knownSections);
  }

  /**
   * Merge a per-card override (three-dot menu: "Change time range", "Hide").
   * Kept separate from `update` so a single menu action does not have to send
   * the whole layout and cannot clobber concurrent edits of other fields.
   */
  async patchSection(
    userId: string,
    patientId: string,
    sectionId: string,
    patch: { hidden?: boolean; range?: string; from?: string; to?: string },
    knownSections: string[],
  ): Promise<ResolvedProgressView> {
    const current = await this.load(userId, patientId);
    const settings: Record<string, ProgressSectionSetting> = {
      ...this.sanitizeSectionSettings(current?.section_settings, knownSections),
    };

    // An unknown section id is a stale client (removed metric): ignore the
    // patch instead of creating a phantom card that can never be rendered.
    if (knownSections.includes(sectionId)) {
      const section: ProgressSectionSetting = {
        hidden: settings[sectionId]?.hidden ?? false,
        range: settings[sectionId]?.range ?? ProgressTimeRange.LAST_30_DAYS,
      };
      if (typeof patch.hidden === 'boolean') section.hidden = patch.hidden;
      const range = normalizeProgressTimeRange(patch.range);
      if (range) section.range = range;
      // Explicit null/'' clears the custom window; undefined leaves it alone.
      if (patch.from !== undefined)
        section.from = this.dayOrNull(patch.from) ?? undefined;
      if (patch.to !== undefined)
        section.to = this.dayOrNull(patch.to) ?? undefined;
      settings[sectionId] = section;
    }

    const hidden = new Set(
      this.onlyKnown(current?.hidden_sections ?? [], knownSections),
    );
    if (typeof patch.hidden === 'boolean') {
      if (patch.hidden) hidden.add(sectionId);
      else hidden.delete(sectionId);
    }

    const saved = await this.repo.save(
      this.repo.create({
        ...current,
        user_id: userId,
        patient_id: patientId,
        section_settings: settings,
        hidden_sections: [...hidden],
      } as ProgressViewConfig),
    );
    return this.resolve(saved, knownSections);
  }

  defaultLayout(knownSections: string[]): ResolvedProgressView {
    return this.resolve(null, knownSections);
  }

  private async load(
    userId: string,
    patientId: string,
  ): Promise<ProgressViewConfig | null> {
    try {
      return await this.repo.findOne({
        where: { user_id: userId, patient_id: patientId },
      });
    } catch (error) {
      // A missing schema (fresh dev DB) must not break the screen.
      this.logger.warn(`view-config load failed: ${(error as Error).message}`);
      return null;
    }
  }

  private resolve(
    stored: ProgressViewConfig | null,
    knownSections: string[],
  ): ResolvedProgressView {
    const savedHidden = this.onlyKnown(
      stored?.hidden_sections ?? [],
      knownSections,
    );
    const savedOrder = this.onlyKnown(
      stored?.section_order ?? [],
      knownSections,
    );
    const rawSettings = stored?.section_settings ?? {};
    const settings = this.sanitizeSectionSettings(rawSettings, knownSections);

    const hiddenFromSettings = Object.entries(settings)
      .filter(([, value]) => value.hidden)
      .map(([key]) => key);
    const hidden = [
      ...new Set(
        [...savedHidden, ...hiddenFromSettings].filter((id) =>
          knownSections.includes(id),
        ),
      ),
    ];

    // Sections missing from the saved order are appended in registry order,
    // so shipping a new metric never requires a data migration.
    const ordered = [
      ...savedOrder.filter((id) => !hidden.includes(id)),
      ...knownSections.filter(
        (id) => !savedOrder.includes(id) && !hidden.includes(id),
      ),
    ];

    const ignored = [
      ...this.knownOnly(knownSections, stored?.hidden_sections ?? []),
      ...this.knownOnly(knownSections, stored?.section_order ?? []),
    ];

    return {
      view_mode:
        normalizeProgressViewMode(stored?.view_mode) ?? ProgressViewMode.LIST,
      time_range:
        normalizeProgressTimeRange(stored?.time_range) ??
        ProgressTimeRange.LAST_30_DAYS,
      custom_from: this.dayOrNull(stored?.custom_from ?? null),
      custom_to: this.dayOrNull(stored?.custom_to ?? null),
      visible_sections: ordered,
      hidden_sections: hidden,
      section_settings: settings,
      ignored_saved_ids: [...new Set(ignored)],
    };
  }

  private sanitizeSectionSettings(
    raw: unknown,
    knownSections: string[],
  ): Record<string, ProgressSectionSetting> {
    const out: Record<string, ProgressSectionSetting> = {};
    if (!raw || typeof raw !== 'object') return out;

    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!knownSections.includes(key) || !value || typeof value !== 'object') {
        continue;
      }
      const candidate = value as Record<string, unknown>;
      const range = isCardRange(candidate.range)
        ? (normalizeProgressTimeRange(candidate.range) as ProgressTimeRange)
        : ProgressTimeRange.LAST_30_DAYS;

      out[key] = {
        hidden: candidate.hidden === true,
        range,
        from: this.dayOrNull(candidate.from),
        to: this.dayOrNull(candidate.to),
      };
    }
    return out;
  }

  private onlyKnown(ids: unknown, known: string[]): string[] {
    if (!Array.isArray(ids)) return [];
    return [
      ...new Set(
        ids.filter(
          (id): id is string => typeof id === 'string' && known.includes(id),
        ),
      ),
    ];
  }

  /** Saved ids that are no longer offered by the registry. */
  private knownOnly(known: string[], ids: unknown): string[] {
    if (!Array.isArray(ids)) return [];
    return ids.filter(
      (id): id is string => typeof id === 'string' && !known.includes(id),
    );
  }

  private dayOrNull(value: unknown): string | null {
    return typeof value === 'string' && DAY_RE.test(value) ? value : null;
  }
}

function isCardRange(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (CHART_CARD_RANGES as string[]).includes(value.trim().toLowerCase())
  );
}
