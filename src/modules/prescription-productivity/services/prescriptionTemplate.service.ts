import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import {
  PrescriptionTemplate,
  PrescriptionTemplateItem,
} from '../../../entities/prescription/prescription-template.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';
import { AuditService } from '../../audit/services/audit.service';

import { CreatePrescriptionTemplateDto } from '../dto/create-prescription-template.dto';
import { UpdatePrescriptionTemplateDto } from '../dto/update-prescription-template.dto';
import { ListPrescriptionTemplatesQueryDto } from '../dto/list-prescription-templates-query.dto';

/** One template line with the catalog display fields resolved. */
export interface PrescriptionTemplateItemRow {
  medication_id: string;
  /**
   * Resolved from the catalog at read time — never a stored snapshot, so a
   * renamed medication shows its current name and a removed catalog row shows
   * an honest null instead of a stale label.
   */
  medication_name: string | null;
  strength: string | null;
  dosage_form: string | null;
  quantity: number;
  dosage: string;
  duration: string | null;
  instructions: string | null;
}

/**
 * The safe template row (list + detail + create/update responses).
 *
 * Owner-scoped productivity data: it carries NO patient identity (§11) and no
 * other pharmacist's data (§39). `pharmacy_id` is deliberately not echoed —
 * the caller's own scope adds nothing to the UI and keeping payloads minimal
 * is the house rule.
 */
export interface PrescriptionTemplateRow {
  template_id: string;
  name: string;
  items: PrescriptionTemplateItemRow[];
  is_favorite: boolean;
  archived_at: Date | null;
  last_used_at: Date | null;
  use_count: number;
  created_at: Date;
  updated_at: Date;
}

/** Stable machine codes the panel maps to Persian (never raw strings). */
export const TEMPLATE_ERRORS = {
  NOT_FOUND: 'PRESCRIPTION_TEMPLATE_NOT_FOUND',
  NAME_TAKEN: 'PRESCRIPTION_TEMPLATE_NAME_TAKEN',
  NAME_BLANK: 'PRESCRIPTION_TEMPLATE_NAME_BLANK',
  DUPLICATE_MEDICATION: 'PRESCRIPTION_TEMPLATE_DUPLICATE_MEDICATION',
  ARCHIVED_NOT_USABLE: 'PRESCRIPTION_TEMPLATE_ARCHIVED',
} as const;

/**
 * PrescriptionTemplateService — QUICK PRESCRIPTION.
 *
 * WHAT THIS IS: a pharmacist-owned library of reusable prescription line sets,
 * so a repeated prescription is a few clicks instead of retyping every field.
 *
 * WHAT THIS IS NOT: clinical decision support. Nothing here recommends a
 * medication, a dose, a duration or a treatment, and nothing is derived from
 * patient data (§2.1). Templates are authored by the pharmacist from their own
 * prior work; ordering by favorite/recency is a filing convenience, not a
 * suitability ranking (§3).
 *
 * SECURITY MODEL (§38, §39) — every method:
 *   1. resolves the canonical Pharmacist through PharmacistContextService
 *      (PRE-002: identity is pharmacist_id, never user_id),
 *   2. filters EVERY query by that pharmacist_id, so a template belonging to
 *      another pharmacist is indistinguishable from one that does not exist
 *      (404 — no IDOR, no existence leak),
 *   3. validates medication ids against the real catalog before persisting, so
 *      a template can never carry invented medication data.
 *
 * IMMUTABILITY (§12, §17, §53): applying a template copies its lines into a
 * draft in the browser; a submitted prescription stores its own item rows and
 * holds no template reference. Updating or archiving a template therefore can
 * never alter a historical prescription.
 */
@Injectable()
export class PrescriptionTemplateService {
  private readonly logger = new Logger(PrescriptionTemplateService.name);

  constructor(
    @InjectRepository(PrescriptionTemplate)
    private readonly templateRepo: Repository<PrescriptionTemplate>,
    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,
    private readonly pharmacistContext: PharmacistContextService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Owner-scoped template list for the picker and the management page.
   *
   * Search is server-side (§48): the browser never downloads the whole library
   * to filter locally. Ordering puts favorites first, then most recently used,
   * then most recently edited — a filing order, never a clinical ranking.
   */
  async list(
    actorUserId: string,
    dto: ListPrescriptionTemplatesQueryDto,
  ): Promise<PrescriptionTemplateRow[]> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);

    const qb = this.templateRepo
      .createQueryBuilder('t')
      .where('t.pharmacist_id = :pharmacistId', {
        pharmacistId: pharmacist.pharmacist_id,
      });

    if (!dto.include_archived) {
      qb.andWhere('t.archived_at IS NULL');
    }
    if (dto.search && dto.search.trim()) {
      qb.andWhere('t.name ILIKE :search', {
        search: `%${dto.search.trim()}%`,
      });
    }

    const rows = await qb
      .orderBy('t.is_favorite', 'DESC')
      .addOrderBy('t.last_used_at', 'DESC', 'NULLS LAST')
      .addOrderBy('t.updated_at', 'DESC')
      .take(Math.min(dto.limit ?? 50, 100))
      .getMany();

    return this.toRows(rows);
  }

  /** Create a template from an explicit pharmacist action (§32, §52). */
  async create(
    actorUserId: string,
    dto: CreatePrescriptionTemplateDto,
  ): Promise<PrescriptionTemplateRow> {
    const { pharmacist, pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(actorUserId);

    const name = this.normalizeName(dto.name);
    const items = this.normalizeItems(dto.items);
    await this.assertMedicationsExist(items);

    let saved: PrescriptionTemplate;
    try {
      saved = await this.templateRepo.save(
        this.templateRepo.create({
          pharmacist_id: pharmacist.pharmacist_id,
          pharmacy_id: pharmacyId,
          name,
          items,
          is_favorite: dto.is_favorite ?? false,
        }),
      );
    } catch (err) {
      throw this.toSaveError(err);
    }

    await this.writeAudit(
      actorUserId,
      saved,
      'pharmacy.prescription_template.create',
    );

    const [row] = await this.toRows([saved]);
    return row;
  }

  /**
   * Edit name and/or lines (§53). Partial: omitted fields stay untouched.
   * Existing prescriptions are unaffected — they hold their own copied rows.
   */
  async update(
    actorUserId: string,
    templateId: string,
    dto: UpdatePrescriptionTemplateDto,
  ): Promise<PrescriptionTemplateRow> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);
    const template = await this.findOwnedOrFail(
      templateId,
      pharmacist.pharmacist_id,
    );

    if (dto.name !== undefined) {
      template.name = this.normalizeName(dto.name);
    }
    if (dto.items !== undefined) {
      template.items = this.normalizeItems(dto.items);
      await this.assertMedicationsExist(template.items);
    }

    let saved: PrescriptionTemplate;
    try {
      saved = await this.templateRepo.save(template);
    } catch (err) {
      throw this.toSaveError(err);
    }

    await this.writeAudit(
      actorUserId,
      saved,
      'pharmacy.prescription_template.update',
    );

    const [row] = await this.toRows([saved]);
    return row;
  }

  /**
   * Duplicate a template (§54) — safer than rebuilding a similar list.
   *
   * The copy inherits the SOURCE row's pharmacy scope, so this path needs no
   * membership re-resolution and cannot widen scope. An explicit `name` lets
   * the UI own the copy's wording (the panel is Persian; the backend stays
   * language-neutral) and falls back to a plain "(copy)" suffix.
   */
  async duplicate(
    actorUserId: string,
    templateId: string,
    name?: string,
  ): Promise<PrescriptionTemplateRow> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);
    const source = await this.findOwnedOrFail(
      templateId,
      pharmacist.pharmacist_id,
    );

    const copyName = this.normalizeName(name ?? `${source.name} (copy)`);

    let saved: PrescriptionTemplate;
    try {
      saved = await this.templateRepo.save(
        this.templateRepo.create({
          pharmacist_id: pharmacist.pharmacist_id,
          pharmacy_id: source.pharmacy_id,
          name: copyName,
          // A deep copy of the lines: the duplicate and the source never share
          // a mutable structure (§12 — editing one must not touch the other).
          items: source.items.map((item) => ({ ...item })),
          is_favorite: false,
        }),
      );
    } catch (err) {
      throw this.toSaveError(err);
    }

    await this.writeAudit(
      actorUserId,
      saved,
      'pharmacy.prescription_template.duplicate',
      {
        source_template_id: source.template_id,
      },
    );

    const [row] = await this.toRows([saved]);
    return row;
  }

  /**
   * Archive instead of destroy (§40). Idempotent: archiving an already
   * archived template returns it unchanged rather than erroring, so a
   * double-click cannot produce a confusing failure.
   */
  async archive(
    actorUserId: string,
    templateId: string,
  ): Promise<PrescriptionTemplateRow> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);
    const template = await this.findOwnedOrFail(
      templateId,
      pharmacist.pharmacist_id,
    );

    if (!template.archived_at) {
      template.archived_at = new Date();
      const saved = await this.templateRepo.save(template);
      await this.writeAudit(
        actorUserId,
        saved,
        'pharmacy.prescription_template.archive',
      );
      const [row] = await this.toRows([saved]);
      return row;
    }

    const [row] = await this.toRows([template]);
    return row;
  }

  /**
   * Set the favorite star (§19, P1-11). A boolean setter, not a toggle: the UI
   * shows the current state, so the request states the intended value and a
   * repeated click cannot flip it the wrong way. Favorites are always an
   * explicit pharmacist choice — never inferred from usage or patient data.
   */
  async setFavorite(
    actorUserId: string,
    templateId: string,
    isFavorite: boolean,
  ): Promise<PrescriptionTemplateRow> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);
    const template = await this.findOwnedOrFail(
      templateId,
      pharmacist.pharmacist_id,
    );

    template.is_favorite = Boolean(isFavorite);
    const saved = await this.templateRepo.save(template);

    const [row] = await this.toRows([saved]);
    return row;
  }

  /**
   * Record that a template was applied to a draft (§11 usage metadata).
   *
   * Purely descriptive: it powers "recently used" ordering. It is NOT a
   * clinical signal and is never used to rank medications by suitability.
   * An archived template cannot be applied, so this answers 404 for one.
   */
  async markUsed(
    actorUserId: string,
    templateId: string,
  ): Promise<PrescriptionTemplateRow> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);
    const template = await this.findOwnedOrFail(
      templateId,
      pharmacist.pharmacist_id,
    );

    if (template.archived_at) {
      throw new NotFoundException({
        code: TEMPLATE_ERRORS.ARCHIVED_NOT_USABLE,
        message: 'Template is archived and can no longer be applied',
      });
    }

    template.last_used_at = new Date();
    template.use_count = (template.use_count ?? 0) + 1;
    const saved = await this.templateRepo.save(template);

    const [row] = await this.toRows([saved]);
    return row;
  }

  /* ───────────────────────── internals ───────────────────────── */

  /**
   * THE ownership gate: `template_id` AND `pharmacist_id` in the same WHERE.
   * Another pharmacist's template and a nonexistent template both answer 404 —
   * no IDOR and no existence leakage (§38).
   */
  private async findOwnedOrFail(
    templateId: string,
    pharmacistId: string,
  ): Promise<PrescriptionTemplate> {
    const template = await this.templateRepo.findOne({
      where: { template_id: templateId, pharmacist_id: pharmacistId },
    });
    if (!template) {
      throw new NotFoundException({
        code: TEMPLATE_ERRORS.NOT_FOUND,
        message: 'Prescription template not found',
      });
    }
    return template;
  }

  private normalizeName(raw: string): string {
    const name = (raw ?? '').trim().replace(/\s+/g, ' ');
    if (!name) {
      throw new BadRequestException({
        code: TEMPLATE_ERRORS.NAME_BLANK,
        message: 'Template name must not be blank',
      });
    }
    return name.slice(0, 120);
  }

  /**
   * Persist a canonical line shape and enforce the ONE product rule the
   * create-prescription flow already lives by: a single prescription may not
   * contain the same medication twice. A template maps 1:1 onto a
   * prescription's items, so accepting duplicates here would hand the
   * pharmacist a draft that can never be submitted (§23 — preserve the
   * existing rule; do not invent a new one).
   */
  private normalizeItems(
    items: CreatePrescriptionTemplateDto['items'],
  ): PrescriptionTemplateItem[] {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.medication_id)) {
        throw new BadRequestException({
          code: TEMPLATE_ERRORS.DUPLICATE_MEDICATION,
          message: `Duplicate medication_id in template items (${item.medication_id})`,
        });
      }
      seen.add(item.medication_id);
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new BadRequestException(
          `quantity must be a positive integer (got ${item.quantity})`,
        );
      }
    }

    return items.map((item) => ({
      medication_id: item.medication_id,
      quantity: item.quantity,
      dosage: item.dosage.trim().slice(0, 100),
      duration: item.duration?.trim()
        ? item.duration.trim().slice(0, 100)
        : null,
      instructions: item.instructions?.trim()
        ? item.instructions.trim().slice(0, 2000)
        : null,
    }));
  }

  /**
   * Catalog validation before persisting — the same authority the prescription
   * create path uses, so a template can never reference invented medication
   * data (§20: do not invent medication data).
   */
  private async assertMedicationsExist(
    items: PrescriptionTemplateItem[],
  ): Promise<void> {
    const ids = items.map((i) => i.medication_id);
    if (!ids.length) return;
    const found = await this.medicationRepo.find({
      where: { medication_id: In(ids) },
      select: ['medication_id'],
    });
    if (found.length !== new Set(ids).size) {
      throw new BadRequestException('Invalid medication_id(s)');
    }
  }

  /** A duplicate live name for this owner is a conflict the UI can explain. */
  /**
   * Maps a persistence failure onto the documented contract error. Returns an
   * Error (never throws by itself) so every call site rethrows a real error
   * object; an unexpected non-Error value becomes a 500 instead of leaking.
   */
  private toSaveError(err: unknown): Error {
    const pgCode = (err as { code?: string })?.code;
    const constraint = String(
      (err as { constraint?: string })?.constraint ?? '',
    );
    if (
      pgCode === '23505' &&
      constraint.includes('UQ_prescription_template_owner_live_name')
    ) {
      return new ConflictException({
        code: TEMPLATE_ERRORS.NAME_TAKEN,
        message: 'A live template with this name already exists',
      });
    }
    if (pgCode === '23514') {
      return new BadRequestException({
        code: TEMPLATE_ERRORS.NAME_BLANK,
        message: 'Template name must not be blank',
      });
    }
    this.logger.error(`Template save failed: ${(err as Error)?.message}`);
    return err instanceof Error
      ? err
      : new InternalServerErrorException('Template save failed');
  }

  /**
   * Resolve catalog display fields for every line in ONE query (no per-row
   * lookups, no N+1) — the same discipline as the pharmacy prescription rows.
   */
  private async toRows(
    templates: PrescriptionTemplate[],
  ): Promise<PrescriptionTemplateRow[]> {
    if (!templates.length) return [];

    const ids = new Set<string>();
    for (const t of templates) {
      for (const item of t.items ?? []) {
        if (item?.medication_id) ids.add(item.medication_id);
      }
    }

    let meds = new Map<string, Medication>();
    if (ids.size) {
      const rows = await this.medicationRepo.find({
        where: { medication_id: In([...ids]) },
        select: ['medication_id', 'name', 'strength', 'dosage_form'],
      });
      meds = new Map(rows.map((m) => [m.medication_id, m]));
    }

    return templates.map((t) => ({
      template_id: t.template_id,
      name: t.name,
      items: (t.items ?? []).map((item) => {
        const med = meds.get(item.medication_id);
        return {
          medication_id: item.medication_id,
          medication_name: med?.name ?? null,
          strength: med?.strength ?? null,
          dosage_form: med?.dosage_form ?? null,
          quantity: item.quantity,
          dosage: item.dosage,
          duration: item.duration ?? null,
          instructions: item.instructions ?? null,
        };
      }),
      is_favorite: Boolean(t.is_favorite),
      archived_at: t.archived_at ?? null,
      last_used_at: t.last_used_at ?? null,
      use_count: t.use_count ?? 0,
      created_at: t.created_at,
      updated_at: t.updated_at,
    }));
  }

  /**
   * Count-only audit payloads — WHO/WHAT/how many lines, never medication or
   * dosage detail (the same discipline as `pharmacy.prescription.create`).
   */
  private async writeAudit(
    actorUserId: string,
    template: PrescriptionTemplate,
    action: string,
    extra?: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.audit.log({
        entityType: 'prescription_template',
        entityId: template.template_id,
        action,
        userId: actorUserId,
        result: 'success',
        payload: {
          pharmacy_id: template.pharmacy_id,
          item_count: (template.items ?? []).length,
          archived: Boolean(template.archived_at),
          ...(extra ?? {}),
        },
      });
    } catch (err) {
      // Audit is best-effort here: these are productivity rows, not clinical
      // mutations, and a failed audit insert must not roll back the action.
      this.logger.warn(
        `Audit write failed for ${action}: ${(err as Error)?.message}`,
      );
    }
  }
}
