import { PharmacyDashboardService } from './pharmacyDashboard.service';
import type { Repository } from 'typeorm';

/**
 * OPS-070 gate — the pharmacy dashboard projection.
 *
 * Every number must be a real pharmacy-scoped aggregate: refill counts per
 * the OPS-060 vocabulary, customers by the CANONICAL OPS-061 definition
 * (total + first-prescription-in-range), low stock from the canonical
 * inventory table. NO consultations key may exist. EXACTLY three data
 * queries (no N+1). Cross-pharmacy scoping is pinned by the param assertion:
 * only the membership-resolved pharmacyId may reach the SQL.
 */

const PHARMACY_A = 'aaaaaaaa-1111-1111-1111-111111111111';
const PHARMACY_B = 'bbbbbbbb-2222-2222-2222-222222222222';

type Cb = {
  select: jest.Mock;
  addSelect: jest.Mock;
  where: jest.Mock;
  groupBy: jest.Mock;
  getRawMany: jest.Mock;
};

function buildService(opts?: { pharmacyId?: string }) {
  const queryLog: Array<{ kind: string; sql: string; params: unknown[] }> = [];

  const cb: Cb = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn((sql: string, params: Record<string, unknown>) => {
      queryLog.push({
        kind: 'qb',
        sql,
        params: Object.values(params ?? {}),
      });
      return cb;
    }),
    groupBy: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue([]),
  };

  const refillRepo = {
    createQueryBuilder: jest.fn(() => cb),
  } as unknown as Repository<never>;

  const rawQuery = jest.fn(
    (sql: string, params: unknown[]): Promise<Record<string, unknown>[]> => {
      queryLog.push({ kind: 'raw', sql, params });
      return Promise.resolve([]);
    },
  );

  const service = new PharmacyDashboardService(
    {
      getPharmacistWithPharmacy: jest.fn().mockResolvedValue({
        pharmacist: {},
        pharmacyId: opts?.pharmacyId ?? PHARMACY_A,
      }),
    } as never,
    refillRepo as never,
    { query: rawQuery } as never,
  );

  return { service, cb, rawQuery, queryLog };
}

describe('PharmacyDashboardService (OPS-070)', () => {
  it('1. aggregates refill counts per status and pins the EXACT OPS-060 vocabulary', async () => {
    const { service, cb } = buildService();
    cb.getRawMany.mockResolvedValue([
      { status: 'PENDING', count: '3' },
      { status: 'APPROVED', count: '2' },
      { status: 'FULFILLED', count: '4' },
    ]);
    const out = await service.getDashboard('u-1', 30);
    expect(out.refills).toEqual({
      PENDING: 3,
      APPROVED: 2,
      REJECTED: 0,
      FULFILLED: 4,
    });
  });

  it('2. a status with no rows is a query-derived zero, and an unknown status can never appear', async () => {
    const { service, cb } = buildService();
    cb.getRawMany.mockResolvedValue([{ status: 'SHIPPED', count: '9' }]);
    const out = await service.getDashboard('u-1', 30);
    expect(out.refills).toEqual({
      PENDING: 0,
      APPROVED: 0,
      REJECTED: 0,
      FULFILLED: 0,
    });
    expect(JSON.stringify(out.refills)).not.toContain('SHIPPED');
  });

  it('3. customers reuse the canonical definition and thread the range param (total + new-in-range)', async () => {
    const { service, rawQuery } = buildService();
    rawQuery.mockImplementation((sql: string) =>
      /prescription\.prescriptions/.test(sql)
        ? Promise.resolve([{ total: 12, new_in_range: 5 }])
        : Promise.resolve([{ low_stock: 7 }]),
    );
    const out = await service.getDashboard('u-1', 14);
    expect(out.customers).toEqual({
      total: 12,
      new_in_range: 5,
      range_days: 14,
    });
    // the range start was passed as the 2nd bind param of the customers query
    const customersCall = rawQuery.mock.calls.find((c) =>
      /prescription\.prescriptions/.test(String(c[0])),
    );
    const rangeStart = customersCall?.[1]?.[1] as Date;
    expect(rangeStart.getTime()).toBeLessThan(Date.now());
    expect(Date.now() - rangeStart.getTime()).toBeLessThan(
      15 * 24 * 60 * 60 * 1000,
    );
  });

  it('4. low stock counts rows at/below the row threshold in the CANONICAL inventory table', async () => {
    const { service, rawQuery } = buildService();
    rawQuery.mockResolvedValue([{ low_stock: 7 }]);
    const out = await service.getDashboard('u-1', 30);
    expect(out.inventory).toEqual({ low_stock: 7 });
    const sql = String(
      rawQuery.mock.calls.find((c) =>
        /pharmacy_inventory/.test(String(c[0])),
      )?.[0],
    );
    expect(sql).toContain('pharmacy.pharmacy_inventory');
    expect(sql).toContain('total_stock <= low_stock_threshold');
  });

  it('5. scoping: ONLY the membership-resolved pharmacyId reaches the SQL (no cross-pharmacy leakage)', async () => {
    const { service, cb, rawQuery } = buildService({ pharmacyId: PHARMACY_B });
    await service.getDashboard('u-1', 30);
    expect(cb.where).toHaveBeenCalledWith('rr.pharmacy_id = :pharmacyId', {
      pharmacyId: PHARMACY_B,
    });
    for (const call of rawQuery.mock.calls) {
      expect(call[1]?.[0]).toBe(PHARMACY_B);
    }
  });

  it('6. exactly THREE data queries — no N+1', async () => {
    const { service, cb, rawQuery } = buildService();
    await service.getDashboard('u-1', 30);
    expect(cb.getRawMany).toHaveBeenCalledTimes(1);
    expect(rawQuery).toHaveBeenCalledTimes(2);
  });

  it('7. an empty pharmacy reports truthful zeros (never nulls or fabricated defaults)', async () => {
    const { service, cb } = buildService();
    cb.getRawMany.mockResolvedValue([]);
    const out = await service.getDashboard('u-1', 30);
    expect(out).toMatchObject({
      refills: { PENDING: 0, APPROVED: 0, REJECTED: 0, FULFILLED: 0 },
      customers: { total: 0, new_in_range: 0, range_days: 30 },
      inventory: { low_stock: 0 },
    });
  });

  it('8. the projection has NO consultations key (OPS-004 has not enabled consultations)', async () => {
    const { service, cb } = buildService();
    cb.getRawMany.mockResolvedValue([{ status: 'PENDING', count: '1' }]);
    const out = (await service.getDashboard('u-1', 30)) as unknown as Record<
      string,
      unknown
    >;
    expect(Object.keys(out)).toEqual(
      expect.arrayContaining([
        'pharmacy_id',
        'generated_at',
        'refills',
        'customers',
        'inventory',
      ]),
    );
    expect('consultations' in out).toBe(false);
    expect(JSON.stringify(out).toLowerCase()).not.toContain('consultation');
  });
});
