import { PharmacyDashboardService } from './pharmacyDashboard.service';
import type { Repository } from 'typeorm';

/**
 * OPS-070 v2 gate (Pharmacy Phase-1) — the pharmacy dashboard projection.
 *
 * Every number must be a real pharmacy-scoped aggregate: refill counts per
 * the OPS-060 vocabulary, prescription counts + status distribution per the
 * DB-pinned CHECK vocabulary, the 5 most recent ACTIONABLE refills as a safe
 * (no-PII) projection, and the top-5 medication usage aggregation with an
 * explicit data-availability state. NO customers / inventory / consultations
 * keys may exist (product boundary: the pharmacy dashboard is not a CRM and
 * not a stock-intelligence surface). EXACTLY five data queries (no N+1).
 * Cross-pharmacy scoping is pinned by the param assertion: only the
 * membership-resolved pharmacyId may reach the SQL.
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

interface BuildOpts {
  pharmacyId?: string;
  pharmacyName?: string | null;
  prescriptions?: Record<string, unknown>[];
  refillCenter?: Record<string, unknown>[];
  medicationUsage?: Record<string, unknown>[];
}

function buildService(opts: BuildOpts = {}) {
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
      if (/pharmacy\.pharmacies/.test(sql)) {
        return Promise.resolve([
          {
            name:
              opts.pharmacyName === undefined
                ? 'داروخانه آ'
                : opts.pharmacyName,
          },
        ]);
      }
      if (/prescription_items/.test(sql)) {
        return Promise.resolve(opts.medicationUsage ?? []);
      }
      if (/refill_requests/.test(sql)) {
        return Promise.resolve(opts.refillCenter ?? []);
      }
      if (/prescription\.prescriptions/.test(sql)) {
        return Promise.resolve(
          opts.prescriptions ?? [
            {
              total: 0,
              today: 0,
              this_week: 0,
              s_pending: 0,
              s_accepted: 0,
              s_rejected: 0,
              s_converted: 0,
              s_cancelled: 0,
              s_expired: 0,
              s_filled: 0,
            },
          ],
        );
      }
      return Promise.resolve([]);
    },
  );

  const service = new PharmacyDashboardService(
    {
      getPharmacistWithPharmacy: jest.fn().mockResolvedValue({
        pharmacist: {},
        pharmacyId: opts.pharmacyId ?? PHARMACY_A,
      }),
    } as never,
    refillRepo as never,
    { query: rawQuery } as never,
  );

  return { service, cb, rawQuery, queryLog };
}

describe('PharmacyDashboardService (OPS-070 v2 — Pharmacy Phase-1)', () => {
  it('1. aggregates refill counts per status and pins the EXACT OPS-060 vocabulary', async () => {
    const { service, cb } = buildService();
    cb.getRawMany.mockResolvedValue([
      { status: 'PENDING', count: '3' },
      { status: 'APPROVED', count: '2' },
      { status: 'FULFILLED', count: '4' },
    ]);
    const out = await service.getDashboard('u-1');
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
    const out = await service.getDashboard('u-1');
    expect(out.refills).toEqual({
      PENDING: 0,
      APPROVED: 0,
      REJECTED: 0,
      FULFILLED: 0,
    });
    expect(JSON.stringify(out.refills)).not.toContain('SHIPPED');
  });

  it('3. the header identity comes from the REAL pharmacy row (never hard-coded)', async () => {
    const { service } = buildService({ pharmacyName: 'داروخانه مرکزی' });
    const out = await service.getDashboard('u-1');
    expect(out.pharmacy_name).toBe('داروخانه مرکزی');

    const missing = buildService({ pharmacyName: null });
    const out2 = await missing.service.getDashboard('u-1');
    expect(out2.pharmacy_name).toBeNull(); // honest null — the panel must not invent a name
  });

  it('4. prescription aggregates pin the EXACT DB CHECK vocabulary (no invented statuses)', async () => {
    const { service } = buildService({
      prescriptions: [
        {
          total: 20,
          today: 2,
          this_week: 7,
          s_pending: 3,
          s_accepted: 5,
          s_rejected: 1,
          s_converted: 2,
          s_cancelled: 1,
          s_expired: 0,
          s_filled: 8,
        },
      ],
    });
    const out = await service.getDashboard('u-1');
    expect(out.prescriptions).toEqual({
      today: 2,
      this_week: 7,
      total: 20,
      by_status: {
        PENDING: 3,
        ACCEPTED: 5,
        REJECTED: 1,
        CONVERTED: 2,
        CANCELLED: 1,
        EXPIRED: 0,
        FILLED: 8,
      },
    });
    // 'partially_filled' does not exist in this domain — it must never appear.
    expect(JSON.stringify(out.prescriptions)).not.toContain('partially_filled');
  });

  it('5. action_center is derived from the SAME refill aggregate — real counts, no extra query, no invented alerts', async () => {
    const { service, cb, rawQuery } = buildService();
    cb.getRawMany.mockResolvedValue([
      { status: 'PENDING', count: '4' },
      { status: 'APPROVED', count: '1' },
      { status: 'FULFILLED', count: '9' },
    ]);
    const out = await service.getDashboard('u-1');
    expect(out.action_center).toEqual({
      pending_refills: 4,
      approved_refills: 1,
    });
    // derivation only — the action center added NO query of its own
    expect(rawQuery).toHaveBeenCalledTimes(4);
  });

  it('6. refill_center projects ONLY safe fields (opaque patient ref, no PII) and only actionable statuses', async () => {
    const created = new Date('2026-09-01T10:00:00Z');
    const { service, rawQuery } = buildService({
      refillCenter: [
        {
          id: 'r-1',
          status: 'PENDING',
          created_at: created,
          patient_ref: 'ab12cd34',
          medication_name: 'Metformin 500',
        },
      ],
    });
    const out = await service.getDashboard('u-1');
    expect(out.refill_center.state).toBe('ok');
    expect(out.refill_center.items).toEqual([
      {
        id: 'r-1',
        patient_ref: 'ab12cd34',
        medication_name: 'Metformin 500',
        status: 'PENDING',
        created_at: created.toISOString(),
      },
    ]);
    const item = out.refill_center.items[0] as Record<string, unknown>;
    expect(Object.keys(item).sort()).toEqual(
      ['created_at', 'id', 'medication_name', 'patient_ref', 'status'].sort(),
    );

    // the SQL only ever selects the two actionable statuses, scoped + bounded
    const sql = String(
      rawQuery.mock.calls.find((c) =>
        /refill_requests/.test(String(c[0])),
      )?.[0],
    );
    expect(sql).toContain(`rr.status IN ('PENDING', 'APPROVED')`);
    expect(sql).toContain('LIMIT 5');
    expect(sql).not.toMatch(
      /p(atient)?\.(first_name|last_name|phone|email|national)/i,
    );
  });

  it('7. refill_center with no actionable rows is a query-derived EMPTY state (never a fake row)', async () => {
    const { service } = buildService({ refillCenter: [] });
    const out = await service.getDashboard('u-1');
    expect(out.refill_center).toEqual({ state: 'empty', items: [] });
  });

  it('8. medication_usage is a simple real aggregation — top 5 by distinct prescriptions', async () => {
    const { service, rawQuery } = buildService({
      medicationUsage: [
        { name: 'Medication A', prescriptions_count: 42 },
        { name: 'Medication B', prescriptions_count: 31 },
      ],
    });
    const out = await service.getDashboard('u-1');
    expect(out.medication_usage.state).toBe('ok');
    expect(out.medication_usage.items).toEqual([
      { name: 'Medication A', prescriptions_count: 42 },
      { name: 'Medication B', prescriptions_count: 31 },
    ]);
    const sql = String(
      rawQuery.mock.calls.find((c) =>
        /prescription_items/.test(String(c[0])),
      )?.[0],
    );
    expect(sql).toContain('COUNT(DISTINCT pi.prescription_id)');
    expect(sql).toContain('LIMIT 5');
    expect(sql).toContain('p.pharmacy_id = $1');
  });

  it('9. medication_usage distinguishes empty (0 prescriptions) from insufficient_data (prescriptions but no resolved names)', async () => {
    const empty = buildService({
      medicationUsage: [],
      prescriptions: [{ total: 0 }],
    });
    const outEmpty = await empty.service.getDashboard('u-1');
    expect(outEmpty.medication_usage).toEqual({
      state: 'empty',
      items: [],
    });

    const insufficient = buildService({
      medicationUsage: [],
      prescriptions: [{ total: 6 }],
    });
    const outIns = await insufficient.service.getDashboard('u-1');
    expect(outIns.medication_usage).toEqual({
      state: 'insufficient_data',
      items: [],
    });
  });

  it('10. scoping: ONLY the membership-resolved pharmacyId reaches the SQL (no cross-pharmacy / cross-org leakage)', async () => {
    const { service, cb, rawQuery } = buildService({ pharmacyId: PHARMACY_B });
    await service.getDashboard('u-1');
    expect(cb.where).toHaveBeenCalledWith('rr.pharmacy_id = :pharmacyId', {
      pharmacyId: PHARMACY_B,
    });
    expect(rawQuery).toHaveBeenCalledTimes(4);
    for (const call of rawQuery.mock.calls) {
      expect(call[1]?.[0]).toBe(PHARMACY_B);
    }
  });

  it('11. exactly FIVE data queries (1 grouped + 4 raw aggregates) — no N+1', async () => {
    const { service, cb, rawQuery } = buildService();
    await service.getDashboard('u-1');
    expect(cb.getRawMany).toHaveBeenCalledTimes(1);
    expect(rawQuery).toHaveBeenCalledTimes(4);
  });

  it('12. NO PII anywhere in the projection (no identity field names, no patient profile keys)', async () => {
    const { service, cb } = buildService();
    cb.getRawMany.mockResolvedValue([{ status: 'PENDING', count: '1' }]);
    const out = await service.getDashboard('u-1');
    const json = JSON.stringify(out).toLowerCase();
    for (const forbidden of [
      'first_name',
      'last_name',
      'phone',
      'email',
      'national',
      'address',
      'birth',
      'patient_id',
    ]) {
      expect(json).not.toContain(forbidden);
    }
  });

  it('13. PRODUCT BOUNDARY: no customers, no inventory, no consultations keys', async () => {
    const { service } = buildService();
    const out = (await service.getDashboard('u-1')) as unknown as Record<
      string,
      unknown
    >;
    expect(out).not.toHaveProperty('customers');
    expect(out).not.toHaveProperty('inventory');
    expect(out).not.toHaveProperty('consultations');
    expect(Object.keys(out).sort()).toEqual(
      [
        'action_center',
        'generated_at',
        'medication_usage',
        'pharmacy_id',
        'pharmacy_name',
        'prescriptions',
        'refill_center',
        'refills',
      ].sort(),
    );
  });

  it('14. an empty pharmacy reports truthful zeros + honest states (never nulls or fabricated defaults)', async () => {
    const { service, cb } = buildService();
    cb.getRawMany.mockResolvedValue([]);
    const out = await service.getDashboard('u-1');
    expect(out).toMatchObject({
      refills: { PENDING: 0, APPROVED: 0, REJECTED: 0, FULFILLED: 0 },
      action_center: { pending_refills: 0, approved_refills: 0 },
      prescriptions: {
        today: 0,
        this_week: 0,
        total: 0,
        by_status: {
          PENDING: 0,
          ACCEPTED: 0,
          REJECTED: 0,
          CONVERTED: 0,
          CANCELLED: 0,
          EXPIRED: 0,
          FILLED: 0,
        },
      },
      refill_center: { state: 'empty', items: [] },
      medication_usage: { state: 'empty', items: [] },
    });
    expect(out.generated_at).toBeTruthy();
  });
});
