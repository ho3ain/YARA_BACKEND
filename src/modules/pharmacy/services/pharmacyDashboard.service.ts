import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';

/**
 * OPS-070 — the pharmacy workspace dashboard projection.
 *
 * EVERY number is a real, pharmacy-scoped SQL aggregate — the same database
 * the operational pages read. Nothing is defaulted, cached-across-requests,
 * or derived on the client:
 *
 *   - `refills`    → COUNT(*) GROUP BY status over `pharmacy.refill_requests`
 *                    for THIS pharmacy. The vocabulary is EXACTLY the OPS-060
 *                    contract (PENDING|APPROVED|REJECTED|FULFILLED). A status
 *                    with no rows is a QUERY-DERIVED 0 (the aggregate covered
 *                    every row; absence means zero rows of that status) — it
 *                    is never a placeholder for unavailable data.
 *   - `customers`  → the CANONICAL OPS-061 customer definition (Decision Log
 *                    row 17: a patient with ≥1 prescription at this pharmacy)
 *                    is reused verbatim — "new" means the patient's FIRST
 *                    prescription at this pharmacy falls inside the range
 *                    (they became a customer here then). `total` is the same
 *                    number `GET /pharmacy/customers` reports as `total`.
 *                    No second customer definition exists.
 *   - `inventory`  → COUNT(*) over `pharmacy.pharmacy_inventory` rows where
 *                    `total_stock <= low_stock_threshold` (the row's own
 *                    threshold — the canonical PHA-003 semantics; defaults
 *                    are column defaults, never invented here).
 *
 * CONSULTATIONS: OPS-004 has NOT enabled a consultation capability, so this
 * projection deliberately has NO consultations key — nothing to render, and
 * no "0 consultations" symmetry card anywhere.
 *
 * Scope & authorization: the pharmacy comes from the actor's ACTIVE
 * membership via PharmacistContextService (the canonical OPS-012 path,
 * shared with the refill queue and the customer projection). A member whose
 * membership is suspended resolves no active membership and fails closed —
 * exactly like every other pharmacy surface (a suspended ACCOUNT cannot
 * even authenticate: `validateUser` refuses non-active users).
 *
 * Performance: exactly THREE aggregate queries per request (plus the
 * membership lookup) — no per-row queries, no N+1.
 */

/** Row shape of the refill GROUP BY aggregate. */
interface RefillStatusCountRow {
  status: string;
  count: number;
}

/** Row shape of the customers total/new aggregate. */
interface CustomersAggregateRow {
  total: number;
  new_in_range: number;
}

interface LowStockRow {
  low_stock: number;
}

@Injectable()
export class PharmacyDashboardService {
  constructor(
    private readonly pharmacistContext: PharmacistContextService,
    @InjectRepository(RefillRequest)
    private readonly refillRequestRepo: Repository<RefillRequest>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async getDashboard(
    pharmacistUserId: string,
    days: number,
  ): Promise<{
    pharmacy_id: string;
    generated_at: string;
    refills: Record<string, number>;
    customers: { total: number; new_in_range: number; range_days: number };
    inventory: { low_stock: number };
  }> {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);

    const rangeStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    // 1) Refill counts per status — ONE grouped query over THIS pharmacy.
    const refillRows = await this.refillRequestRepo
      .createQueryBuilder('rr')
      .select('rr.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('rr.pharmacy_id = :pharmacyId', { pharmacyId })
      .groupBy('rr.status')
      .getRawMany<RefillStatusCountRow>();

    const refills: Record<string, number> = {
      PENDING: 0,
      APPROVED: 0,
      REJECTED: 0,
      FULFILLED: 0,
    };
    for (const row of refillRows) {
      // Only the contract vocabulary can appear (DB CHECK-pinned).
      if (row.status in refills) refills[row.status] = Number(row.count);
    }

    // 2) Customers — the OPS-061 definition verbatim (≥1 prescription here);
    //    "new" = first prescription at this pharmacy inside the range.
    const customerRows = await this.dataSource.query<CustomersAggregateRow[]>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE first_at >= $2)::int AS new_in_range
         FROM (
              SELECT patient_id, MIN(created_at) AS first_at
                FROM prescription.prescriptions
               WHERE pharmacy_id = $1
               GROUP BY patient_id
         ) t`,
      [pharmacyId, rangeStart],
    );

    // 3) Low stock — the canonical inventory semantics (row's own threshold).
    const lowStockRows = await this.dataSource.query<LowStockRow[]>(
      `SELECT COUNT(*)::int AS low_stock
         FROM pharmacy.pharmacy_inventory
        WHERE pharmacy_id = $1
          AND total_stock <= low_stock_threshold`,
      [pharmacyId],
    );

    return {
      pharmacy_id: pharmacyId,
      generated_at: new Date().toISOString(),
      refills,
      customers: {
        total: customerRows[0]?.total ?? 0,
        new_in_range: customerRows[0]?.new_in_range ?? 0,
        range_days: days,
      },
      inventory: {
        low_stock: lowStockRows[0]?.low_stock ?? 0,
      },
    };
  }
}
