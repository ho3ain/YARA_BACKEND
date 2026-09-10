import { SupportTaxonomyService } from './support-taxonomy.service';

/**
 * OPS-051 unit gate — the read-only taxonomy projection: enabled-only
 * (a disabled category is never offered as a filter choice), Persian-name
 * ordering, the documented 200-row bound, and a truthful empty envelope
 * when the taxonomy has no enabled rows. No writes exist on this surface.
 */

const category = (over: Record<string, unknown> = {}) => ({
  id: 'c-1',
  slug: 'account',
  name_fa: 'حساب کاربری',
  parent_id: null,
  ...over,
});

function buildService(rows: unknown[]) {
  const qb: Record<string, jest.Mock> = {};
  for (const m of ['select', 'where', 'orderBy', 'take'])
    qb[m] = jest.fn().mockReturnThis();
  qb.getMany = jest.fn().mockResolvedValue(rows);

  const categories = {
    createQueryBuilder: jest.fn(() => qb),
  };

  const service = new SupportTaxonomyService(categories as unknown as never);
  return { service, qb, categories };
}

describe('SupportTaxonomyService — listEnabled (OPS-051)', () => {
  it('returns the enabled categories with their REAL fields only', async () => {
    const { service, qb } = buildService([
      category(),
      category({ id: 'c-2', slug: 'connection', name_fa: 'اتصال‌ها' }),
    ]);

    const result = await service.listEnabled();

    expect(result).toEqual({
      items: [
        { id: 'c-1', slug: 'account', name_fa: 'حساب کاربری', parent_id: null },
        { id: 'c-2', slug: 'connection', name_fa: 'اتصال‌ها', parent_id: null },
      ],
    });
    // exactly the projection the contract promises — nothing extra
    expect(Object.keys(result.items[0]).sort()).toEqual(
      ['id', 'name_fa', 'parent_id', 'slug'].sort(),
    );
    // the enabled-only filter is in the DATA-ACCESS layer, not a UI filter
    expect(qb.where).toHaveBeenCalledWith('c.enabled = :enabled', {
      enabled: true,
    });
    expect(qb.orderBy).toHaveBeenCalledWith('c.name_fa', 'ASC');
    expect(qb.take).toHaveBeenCalledWith(200);
  });

  it('answers a truthful empty envelope when no categories are enabled', async () => {
    const { service } = buildService([]);
    await expect(service.listEnabled()).resolves.toEqual({ items: [] });
  });
});
