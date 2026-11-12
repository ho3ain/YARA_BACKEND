import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';
import { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import { PharmacyInventory } from '../../../entities/pharmacy/pharmacy-inventory.entity';
import { ContentProduct } from '../entities/content-product.entity';
import { ContentArticle } from '../entities/content-article.entity';
import { AuditService } from '../../audit/services/audit.service';

/**
 * Article ↔ product, where a product is a real medication row and eligibility is
 * real stock.
 *
 * The database has no commerce aggregate — no price, no margin, no cart — so
 * this service does not pretend otherwise: it validates that the medication
 * exists in `medication.medications`, and it answers "can a reader actually get
 * this today?" from `pharmacy.pharmacy_inventory` (stock minus what is already
 * reserved, at a pharmacy that is still active). Anything a storefront needs
 * later is a different phase; nothing here invents a placeholder for it.
 *
 * Eligibility is deliberately not a ranking input. It is a *filter*: an article
 * may be shown whether or not its product is available, and only the slot's
 * product offer disappears. Ranking content by product availability is how a
 * health app ends up promoting what the warehouse happens to have.
 */
export interface ProductEligibility {
  product_id: string;
  medication_id: string;
  eligible: boolean;
  available_units: number;
  pharmacy_count: number;
}

@Injectable()
export class ContentProductService {
  constructor(
    @InjectRepository(ContentProduct)
    private readonly products: Repository<ContentProduct>,
    @InjectRepository(Medication)
    private readonly medications: Repository<Medication>,
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    private readonly audit: AuditService,
  ) {}

  async attach(params: {
    article_id: string;
    medication_id: string;
    slot_id?: string | null;
    sort_order?: number;
    enabled?: boolean;
    actor_user_id: string;
  }): Promise<ContentProduct> {
    const article = await this.articles.findOne({
      where: { id: params.article_id },
    });
    if (!article) throw new NotFoundException('ARTICLE_NOT_FOUND');

    const medication = await this.medications.findOne({
      where: { medication_id: params.medication_id },
    });
    if (!medication) {
      throw new BadRequestException({
        error_code: 'PRODUCT_MEDICATION_UNKNOWN',
        message:
          'a content product must reference a row in medication.medications; free-text product names are not accepted',
      });
    }

    const existing = await this.products.findOne({
      where: {
        article_id: params.article_id,
        medication_id: medication.medication_id,
      },
    });

    const row = this.products.create({
      ...(existing ?? {}),
      article_id: params.article_id,
      medication_id: medication.medication_id,
      slot_id: params.slot_id ?? existing?.slot_id ?? null,
      sort_order: params.sort_order ?? existing?.sort_order ?? 1,
      enabled: params.enabled ?? true,
    });
    const saved = await this.products.save(row);

    await this.audit.log({
      entityType: 'content.product',
      entityId: saved.id,
      action: existing ? 'update' : 'create',
      userId: params.actor_user_id,
      payload: {
        article_id: params.article_id,
        medication_id: medication.medication_id,
        slot_id: saved.slot_id,
        enabled: saved.enabled,
      },
    });

    return saved;
  }

  async listForArticle(articleId: string): Promise<ContentProduct[]> {
    return this.products.find({
      where: { article_id: articleId },
      order: { sort_order: 'ASC' },
    });
  }

  async remove(
    productId: string,
    actorUserId: string,
  ): Promise<{ deleted: true }> {
    const row = await this.products.findOne({ where: { id: productId } });
    if (!row) throw new NotFoundException('PRODUCT_MAPPING_NOT_FOUND');
    await this.products.remove(row);
    await this.audit.log({
      entityType: 'content.product',
      entityId: productId,
      action: 'delete',
      userId: actorUserId,
      payload: { article_id: row.article_id, medication_id: row.medication_id },
    });
    return { deleted: true };
  }

  /**
   * Availability comes from the inventory table the pharmacies already maintain.
   * A medication with no inventory row anywhere is not eligible — it is not
   * "unknown, assume yes", because the offer is what the reader would act on.
   */
  async eligibilityFor(
    products: readonly ContentProduct[],
  ): Promise<Map<string, ProductEligibility>> {
    const out = new Map<string, ProductEligibility>();
    const medicationIds = [
      ...new Set(products.map((product) => product.medication_id)),
    ];
    if (!medicationIds.length) return out;

    const rows = await this.dataSourceStock(medicationIds);
    const byMedication = new Map<
      string,
      { units: number; pharmacies: number }
    >();
    for (const row of rows) {
      const key = String(row.medication_id);
      const current = byMedication.get(key) ?? { units: 0, pharmacies: 0 };
      byMedication.set(key, {
        units: current.units + Number(row.available_units ?? 0),
        pharmacies: current.pharmacies + 1,
      });
    }

    for (const product of products) {
      const stock = byMedication.get(product.medication_id) ?? {
        units: 0,
        pharmacies: 0,
      };
      out.set(product.id, {
        product_id: product.id,
        medication_id: product.medication_id,
        eligible: product.enabled && stock.units > 0,
        available_units: stock.units,
        pharmacy_count: stock.pharmacies,
      });
    }
    return out;
  }

  /** One grouped query instead of N, and it never selects reader data. */
  private async dataSourceStock(
    medicationIds: string[],
  ): Promise<
    Array<{ medication_id: string; available_units: string | number }>
  > {
    return (
      this.products
        .createQueryBuilder('cp')
        .select('inv.medication_id', 'medication_id')
        .addSelect(
          'SUM(GREATEST(inv.total_stock - inv.reserved_stock, 0))',
          'available_units',
        )
        // The joined tables are named by their entity classes, not by a
        // `schema.table` string: a QueryBuilder reads the first argument of a join as
        // an alias path, so `'pharmacy.pharmacy_inventory'` fails with
        // `"pharmacy" alias was not found` before the statement is ever sent. FROM
        // accepts a table name; JOIN does not.
        .innerJoin(
          PharmacyInventory,
          'inv',
          'inv."medication_id" = cp."medication_id"',
        )
        .innerJoin(Pharmacy, 'ph', 'ph."pharmacy_id" = inv."pharmacy_id"')
        .where('cp."medication_id" IN (:...ids)', { ids: medicationIds })
        .andWhere('ph."is_active" = TRUE')
        .groupBy('inv.medication_id')
        .getRawMany<{
          medication_id: string;
          available_units: string | number;
        }>()
    );
  }

  /** Ids of the products that are currently offerable, for the publish gate. */
  async eligibleProductIds(
    products: readonly ContentProduct[],
  ): Promise<string[]> {
    const map = await this.eligibilityFor(products);
    return [...map.values()]
      .filter((entry) => entry.eligible)
      .map((entry) => entry.product_id);
  }

  async assertMedicationsExist(ids: readonly string[]): Promise<Medication[]> {
    if (!ids.length) return [];
    const rows = await this.medications.find({
      where: { medication_id: In([...ids]) },
    });
    const found = new Set(rows.map((row) => row.medication_id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length) {
      throw new BadRequestException({
        error_code: 'ARTICLE_MEDICATION_UNKNOWN',
        message:
          'one or more medication ids are not in the medication catalogue',
        details: [...new Set(missing)].slice(0, 10),
      });
    }
    return rows;
  }
}
