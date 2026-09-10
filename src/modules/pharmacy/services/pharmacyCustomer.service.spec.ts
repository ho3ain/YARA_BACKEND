import { readFileSync } from 'fs';
import { join } from 'path';

import { NotFoundException } from '@nestjs/common';

import { PharmacyCustomerService } from './pharmacyCustomer.service';
import type { Patient } from '../../../entities/user-profiles/patient.entity';

/**
 * OPS-061 gate — «My customers» projection.
 *
 * Definition (Decision Log row 17, PO-SIGNED): customer = ≥1 prescription
 * AT THIS pharmacy; refills are an activity signal, never membership.
 * Membership-scoped (suspended denied upstream), no global listing, PII
 * (name) gated by `pharmacy.customer.pii.read` at the route, deterministic
 * pagination, EXACTLY the pinned query counts (no N+1), uniform 404 for
 * non-customers (no existence leak), `pharmacy.customer.view` audit with
 * NO PII in the payload.
 */

const PHARMACY_A = 'aaaaaaaa-1111-1111-1111-111111111111';

type QueryLog = Array<{ sql: string; params: unknown[] }>;

type FixtureCustomer = {
  patient_id: string;
  prescriptions?: number;
  refills?: number;
};

function resolveQuery(
  sql: string,
  params: unknown[],
  customers: FixtureCustomer[],
  rawRows: Array<
    {
      patient_id: string;
      prescriptions?: number;
      refill_request_count?: number;
    } & Record<string, unknown>
  >,
): unknown {
  if (/COUNT\(DISTINCT patient_id\)/.test(sql)) {
    return [{ total: rawRows.length }];
  }
  if (/ORDER BY created_at DESC/.test(sql) && /prescriptions/.test(sql)) {
    return [
      { prescription_id: 'rx-1', status: 'ACCEPTED', created_at: new Date() },
      { prescription_id: 'rx-2', status: 'FILLED', created_at: new Date() },
    ];
  }
  if (/prescription\.prescriptions/.test(sql) && /patient_id = \$2/.test(sql)) {
    const pid = params[1];
    const hit = customers.find((c) => c.patient_id === pid);
    // mirror the rawRows default: presence = 1 prescription unless stated
    return [{ prescription_count: hit ? (hit.prescriptions ?? 1) : 0 }];
  }
  if (
    /GROUP BY patient_id/.test(sql) &&
    /prescription\.prescriptions/.test(sql)
  ) {
    const limit = Number(params[1]);
    const offset = Number(params[2] ?? 0);
    return rawRows.slice(offset, offset + limit);
  }
  if (/user_profiles\.patients/.test(sql)) {
    return rawRows.map((r) => ({
      patient_id: r.patient_id,
      first_name: 'نام',
      last_name: 'فامیلی',
    }));
  }
  if (/ORDER BY created_at DESC/.test(sql) && /refill_requests/.test(sql)) {
    return [{ id: 'rr-1', status: 'PENDING', created_at: new Date() }];
  }
  if (/GROUP BY status/.test(sql)) {
    return [
      { status: 'PENDING', count: 1 },
      { status: 'APPROVED', count: 1 },
    ];
  }
  return [];
}

function buildService(opts: {
  customers?: Array<{
    patient_id: string;
    prescriptions?: number;
    refills?: number;
  }>;
  pharmacyId?: string;
  contextError?: Error;
  patient?: Partial<Patient> | null;
}) {
  const queryLog: QueryLog = [];

  const customers = opts.customers ?? [];
  // Naive in-memory stand-in for the two raw aggregate queries: page rows
  // (GROUP BY) and per-patient counts.
  const rawRows = customers.map((c) => ({
    patient_id: c.patient_id,
    prescription_count: c.prescriptions ?? 1,
    first_prescription_at: new Date('2026-08-01T10:00:00Z'),
    last_prescription_at: new Date('2026-09-01T10:00:00Z'),
    refill_request_count: c.refills ?? 0,
    last_refill_request_at: c.refills ? new Date('2026-09-05T10:00:00Z') : null,
  }));

  const dataSource = {
    query: jest.fn((sql: string, params: unknown[]): Promise<unknown> => {
      queryLog.push({ sql, params });
      return Promise.resolve(resolveQuery(sql, params, customers, rawRows));
    }),
  };

  const pharmacistContext = {
    getPharmacistWithPharmacy: opts.contextError
      ? jest.fn().mockRejectedValue(opts.contextError)
      : jest.fn().mockResolvedValue({
          pharmacist: {},
          pharmacyId: opts.pharmacyId ?? PHARMACY_A,
        }),
  };

  const auditLog = jest.fn();
  auditLog.mockResolvedValue(undefined);

  const patients = {
    findOne: jest.fn().mockResolvedValue(
      opts.patient === undefined
        ? ({
            patient_id: 'p-1',
            first_name: 'نام',
            last_name: 'فامیلی',
            created_at: new Date('2026-01-01T00:00:00Z'),
          } as Patient)
        : opts.patient,
    ),
  };

  const service = new PharmacyCustomerService(
    pharmacistContext as never,
    { log: auditLog } as never,
    patients as never,
    dataSource as never,
  );

  return {
    service,
    queryLog,
    pharmacistContext,
    auditLog,
    patients,
    dataSource,
  };
}

/** Typed finder over audit.log.mock.calls (mock.calls is any[]). */
const auditCall = (
  audit: jest.Mock,
  index: number,
): { action: string; payload: Record<string, unknown> } =>
  (
    audit.mock.calls as Array<
      [{ action: string; payload: Record<string, unknown> }]
    >
  )[index][0];

describe('PharmacyCustomerService — «my customers» (OPS-061)', () => {
  it('1. list derives customers from prescriptions AT the pharmacy (membership-scoped, no client pharmacy_id)', async () => {
    const { service, queryLog } = buildService({
      customers: [{ patient_id: 'p-1', prescriptions: 3, refills: 2 }],
    });
    const result = await service.listCustomers('ph-1', { page: 1, limit: 50 });
    expect(result.pharmacy_id).toBe(PHARMACY_A);
    // every pharmacy-scoped raw query is pinned to the member pharmacy
    for (const q of queryLog) {
      if (/prescriptions|refill_requests/.test(q.sql) && q.params.length) {
        expect(q.params[0]).toBe(PHARMACY_A);
      }
    }
  });

  it('2. a suspended/inactive member is denied upstream BEFORE any query runs (fail closed)', async () => {
    const { service, queryLog } = buildService({
      contextError: new Error('Pharmacist has no active pharmacy membership'),
    });
    await expect(
      service.listCustomers('suspended', { page: 1, limit: 50 }),
    ).rejects.toThrow(/no active pharmacy membership/);
    expect(queryLog).toHaveLength(0);
  });

  it('3-4. deterministic pagination: stable ORDER (last activity desc, patient_id tiebreak), 1-based page/limit envelope with total', async () => {
    const { service, queryLog } = buildService({
      customers: [{ patient_id: 'b-2' }, { patient_id: 'a-1' }],
    });
    const page2 = await service.listCustomers('ph-1', { page: 2, limit: 1 });
    expect(page2.page).toBe(2);
    expect(page2.limit).toBe(1);
    expect(page2.total).toBe(2);
    expect(page2.customers).toHaveLength(1);
    // the aggregate page query carries LIMIT/OFFSET + deterministic ORDER BY
    const listQuery = queryLog.find((q) => /GROUP BY patient_id/.test(q.sql));
    expect(listQuery?.sql).toMatch(
      /ORDER BY MAX\(created_at\) DESC, patient_id ASC/,
    );
    // page=2, limit=1 → LIMIT 1 OFFSET 1
    expect(listQuery?.params).toEqual([PHARMACY_A, 1, 1]);
  });

  it('5. NO N+1: a page of 100 customers costs exactly 3 queries (total, page aggregate, names)', async () => {
    const hundred = Array.from({ length: 100 }, (_, i) => ({
      patient_id: `p-${i}`,
    }));
    const { service, queryLog } = buildService({ customers: hundred });
    await service.listCustomers('ph-1', { page: 1, limit: 100 });
    expect(queryLog).toHaveLength(3);
    // names are fetched in ONE ANY() query for the page, never per row
    const namesQuery = queryLog.find((q) =>
      /user_profiles\.patients/.test(q.sql),
    );
    expect(namesQuery?.sql).toMatch(/ANY\(\$1::uuid\[\]\)/);
  });

  it('6. refill counts join on the SAME pharmacy — another pharmacy’s refills never inflate my numbers', async () => {
    const { service } = buildService({
      customers: [{ patient_id: 'p-1', prescriptions: 2, refills: 1 }],
    });
    const result = await service.listCustomers('ph-1', { page: 1, limit: 50 });
    // the refill aggregate subquery is pharmacy-pinned (asserted by query 1
    // loop) — here we pin the projection contract: refills are an ACTIVITY
    // SIGNAL (row 17), returned alongside, never as customer-ship.
    expect(result.customers[0]).toMatchObject({
      patient_id: 'p-1',
      prescription_count: 2,
      refill_request_count: 1,
    });
  });

  it('7. count equality with the SQL truth: total == COUNT(DISTINCT patient_id) of prescriptions at the pharmacy', async () => {
    const { service, queryLog } = buildService({
      customers: [
        { patient_id: 'p-1' },
        { patient_id: 'p-2' },
        { patient_id: 'p-3' },
      ],
    });
    const result = await service.listCustomers('ph-1', { page: 1, limit: 2 });
    expect(result.total).toBe(3);
    expect(result.customers).toHaveLength(2); // page bounded
    const totalQuery = queryLog.find((q) =>
      /COUNT\(DISTINCT patient_id\)/.test(q.sql),
    );
    expect(totalQuery?.sql).toMatch(/FROM prescription\.prescriptions/);
    expect(totalQuery?.params).toEqual([PHARMACY_A]);
  });

  it('8. list audit: pharmacy.customer.view with ids/counts ONLY — no names in the payload', async () => {
    const { service, auditLog } = buildService({
      customers: [{ patient_id: 'p-1' }],
    });
    await service.listCustomers('ph-1', { page: 1, limit: 50 });
    expect(auditLog).toHaveBeenCalledTimes(1);
    const call = auditCall(auditLog, 0);
    expect(call).toMatchObject({
      entityType: 'pharmacy',
      entityId: PHARMACY_A,
      action: 'pharmacy.customer.view',
      userId: 'ph-1',
      result: 'success',
    });
    expect(JSON.stringify(call.payload)).not.toMatch(
      /نام|first_name|last_name/,
    );
  });

  it('9-10. detail: a customer of the pharmacy resolves; a NON-customer (incl. cross-pharmacy or nonexistent) is a uniform 404 — no existence leak', async () => {
    const { service } = buildService({
      customers: [{ patient_id: 'p-1' }],
    });
    const detail = await service.getCustomer('ph-1', 'p-1');
    expect(detail.customer.patient_id).toBe('p-1');

    const { service: s2 } = buildService({
      customers: [{ patient_id: 'p-1' }],
    });
    // p-OTHER has no prescriptions at THIS pharmacy → 404, identical to a
    // nonexistent patient
    await expect(s2.getCustomer('ph-1', 'p-OTHER')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(s2.getCustomer('ph-1', 'p-OTHER')).rejects.toThrow(
      /Customer not found for this pharmacy/,
    );
  });

  it('11. detail projection is pharmacy-scoped and BOUNDED: prescriptions/refills of THIS pharmacy, latest ≤20, no clinical domains', async () => {
    const { service, queryLog } = buildService({
      customers: [{ patient_id: 'p-1', prescriptions: 5, refills: 2 }],
    });
    const detail = await service.getCustomer('ph-1', 'p-1');
    expect(detail.prescriptions.recent).toHaveLength(2);
    expect(detail.prescriptions.total).toBe(5);
    expect(detail.refills.total).toBe(2);
    expect(detail.refills.by_status).toEqual({ PENDING: 1, APPROVED: 1 });
    // every detail activity query carries both scope pins (bounded lists
    // add LIMIT 20; the totals roll-up needs no limit)
    for (const q of queryLog) {
      if (/ORDER BY created_at DESC/.test(q.sql)) {
        expect(q.params).toEqual([PHARMACY_A, 'p-1', 20]);
      }
      if (/GROUP BY status/.test(q.sql)) {
        expect(q.params).toEqual([PHARMACY_A, 'p-1']);
      }
    }
    const rawSource = readFileSync(
      join(__dirname, 'pharmacyCustomer.service.ts'),
      'utf8',
    );
    // strip doc comments (they DOCUMENT the exclusions), then assert the
    // forbidden clinical schemas/domains are never touched by CODE
    const codeOnly = rawSource
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(codeOnly).not.toMatch(/tracking\.|measurement|symptom|diagnos/i);
  });

  it('12. identity in detail comes from the patients profile select — exactly the pinned columns', async () => {
    const { service, patients } = buildService({
      customers: [{ patient_id: 'p-1' }],
    });
    const detail = await service.getCustomer('ph-1', 'p-1');
    expect(patients.findOne).toHaveBeenCalledWith({
      where: { patient_id: 'p-1' },
      select: ['patient_id', 'first_name', 'last_name', 'created_at'],
    });
    expect(detail.customer.first_name).toBe('نام');
  });

  it('13. detail audit carries ids/counts/section keys — never names', async () => {
    const { service, auditLog } = buildService({
      customers: [{ patient_id: 'p-1' }],
    });
    await service.getCustomer('ph-1', 'p-1');
    const call = auditCall(auditLog, 0);
    expect(call).toMatchObject({
      action: 'pharmacy.customer.view',
      entityType: 'pharmacy',
      entityId: PHARMACY_A,
    });
    expect(call.payload).toMatchObject({
      view: 'detail',
      patient_id: 'p-1',
      sections: ['identity', 'prescriptions', 'refills'],
    });
    expect(JSON.stringify(call.payload)).not.toMatch(/نام|فامیلی/);
  });

  it('14. no permission widening: the service derives scope ONLY from membership context (source audit)', () => {
    const source = readFileSync(
      join(__dirname, 'pharmacyCustomer.service.ts'),
      'utf8',
    );
    expect(source).toContain('getPharmacistWithPharmacy');
    // no pharmacy_id accepted from callers, no deprecated column boundary
    expect(source).not.toMatch(/pharmacy_id:\s*string\s*[,)]/);
    expect(source).not.toMatch(/Pharmacist\.pharmacy_id/);
  });

  it('15. listCustomers requires an explicit query object (page/limit defaults live in the DTO; service keeps envelope honest)', async () => {
    const { service } = buildService({ customers: [{ patient_id: 'p-1' }] });
    const result = await service.listCustomers('ph-1', { page: 1, limit: 50 });
    expect(result).toMatchObject({
      pharmacy_id: PHARMACY_A,
      total: 1,
      page: 1,
      limit: 50,
    });
    expect(result.customers[0].first_name).toBe('نام'); // PII gated at route
  });

  it('16. empty pharmacy → empty page (truthful zero), still audited', async () => {
    const { service, auditLog } = buildService({ customers: [] });
    const result = await service.listCustomers('ph-1', { page: 1, limit: 50 });
    expect(result).toMatchObject({ total: 0, customers: [] });
    expect(auditLog).toHaveBeenCalledTimes(1);
  });
});
