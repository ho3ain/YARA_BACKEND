import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { SupportCategory } from '../../../entities/communication/support-taxonomy.entity';

/**
 * OPS-051 — read-only support taxonomy projection.
 *
 * The inbox category filter needs the REAL category list; no list endpoint
 * existed anywhere (preflight gap, disclosed). This service answers the one
 * read the panel needs over the canonical `communication.support_categories`
 * table — the SAME table ticket create/assignment already validates against
 * (OPS-040). Enabled rows only (a disabled category must not be offered as a
 * NEW filter choice), name_fa ordering for the Persian UI, hard-bounded at
 * 200 rows (a taxonomy is small; the bound is documented contract, not an
 * estimate). No writes live here — OPS-054 adds the sanctioned admin CRUD
 * around the same table.
 */
export const SUPPORT_CATEGORIES_MAX = 200;

@Injectable()
export class SupportTaxonomyService {
  constructor(
    @InjectRepository(SupportCategory)
    private readonly categories: Repository<SupportCategory>,
  ) {}

  async listEnabled(): Promise<{
    items: Array<
      Pick<SupportCategory, 'id' | 'slug' | 'name_fa' | 'parent_id'>
    >;
  }> {
    const items = await this.categories
      .createQueryBuilder('c')
      .select(['c.id', 'c.slug', 'c.name_fa', 'c.parent_id'])
      .where('c.enabled = :enabled', { enabled: true })
      .orderBy('c.name_fa', 'ASC')
      .take(SUPPORT_CATEGORIES_MAX)
      .getMany();
    return { items };
  }
}
