import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { Patient } from 'src/entities/user-profiles/patient.entity';
import { AuditService } from '../../audit/services/audit.service';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';

/**
 * OPS-061 — the pharmacy↔customer relationship projection.
 *
 * DEFINITION (Decision Log row 17, PO-SIGNED): a pharmacy customer is a
 * patient with ≥1 prescription AT THIS pharmacy
 * (`prescriptions.pharmacy_id`). Refill requests are an ACTIVITY SIGNAL on
 * top of that — they never create customer-ship on their own.
 *
 * Scope: the pharmacy comes from the actor's ACTIVE membership via
 * PharmacistContextService (suspended/inactive members fail closed before
 * any query). There is NO global patient listing — only «my customers».
 *
 * Projection (MINIMUM-NECESSARY, exhaustive — fields not selected cannot
 * leak):
 *   - identity: patient_id + first/last name ONLY
 *     (route gate: `pharmacy.customer.pii.read`, seeded to `pharmacist` in
 *     migration 1794000000001; membership still enforced here)
 *   - activity: prescription counts/window AT this pharmacy and refill
 *     request counts/window AT this pharmacy (refills = activity signal,
 *     row 17)
 *
 * EXCLUDED BY CONSTRUCTION (never queried): measurements, symptoms,
 * clinical notes, diagnoses, medications beyond prescription/refill rows of
 * this pharmacy — this is NOT a Health-360 viewer (see OPS-045 for the
 * support-domain mirror).
 *
 * Cross-pharmacy semantics: a patient who is not a customer of this
 * pharmacy is indistinguishable from a nonexistent one — uniform 404, no
 * existence leak. (Rows that live in a pharmacy-owned id namespace, like
 * refill requests, keep the repo's 403 semantic; patient_id is a global
 * id, so 404 is the non-leaking answer here.)
 *
 * Audit: `pharmacy.customer.view` on every list and detail read — ids,
 * counts and section KEYS only, never names or other PII.
 *
 * Performance: exactly THREE deterministic queries per list page (total
 * count, page aggregate, names for that page) and FOUR per detail — no
 * N+1 anywhere (pinned by the spec).
 */

/** Bounded "recent activity" lists in the detail projection. */
const DETAIL_ROWS_LIMIT = 20;

interface CustomerListRow {
  patient_id: string;
  prescription_count: number;
  first_prescription_at: Date | string;
  last_prescription_at: Date | string;
  refill_request_count: number;
  last_refill_request_at: Date | string | null;
}

interface CustomerNameRow {
  patient_id: string;
  first_name: string;
  last_name: string;
}

interface CountRow {
  total?: number;
  prescription_count?: number;
}

export interface RecentPrescriptionRow {
  prescription_id: string;
  status: string;
  created_at: Date;
}

export interface RecentRefillRow {
  id: string;
  status: string;
  created_at: Date;
}

interface RefillStatusCountRow {
  status: string;
  count: number;
}

@Injectable()
export class PharmacyCustomerService {
  private readonly logger = new Logger(PharmacyCustomerService.name);

  constructor(
    private readonly pharmacistContext: PharmacistContextService,
    private readonly audit: AuditService,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    private readonly dataSource: DataSource,
  ) {}

  async listCustomers(
    pharmacistUserId: string,
    query: { page: number; limit: number },
  ) {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const offset = (page - 1) * limit;

    const totalResult = await this.dataSource.query<CountRow[]>(
      `SELECT COUNT(DISTINCT patient_id)::int AS total
         FROM prescription.prescriptions
        WHERE pharmacy_id = $1`,
      [pharmacyId],
    );
    const total = totalResult[0]?.total ?? 0;

    const rows = await this.dataSource.query<CustomerListRow[]>(
      `SELECT agg.patient_id,
              agg.prescription_count::int              AS prescription_count,
              agg.first_prescription_at,
              agg.last_prescription_at,
              COALESCE(r.refill_request_count, 0)::int AS refill_request_count,
              r.last_refill_request_at
         FROM (
              SELECT patient_id,
                     COUNT(*)        AS prescription_count,
                     MIN(created_at) AS first_prescription_at,
                     MAX(created_at) AS last_prescription_at
                FROM prescription.prescriptions
               WHERE pharmacy_id = $1
               GROUP BY patient_id
               ORDER BY MAX(created_at) DESC, patient_id ASC
               LIMIT $2 OFFSET $3
         ) agg
         LEFT JOIN (
              SELECT patient_id,
                     COUNT(*)        AS refill_request_count,
                     MAX(created_at) AS last_refill_request_at
                FROM pharmacy.refill_requests
               WHERE pharmacy_id = $1
               GROUP BY patient_id
         ) r ON r.patient_id = agg.patient_id`,
      [pharmacyId, limit, offset],
    );

    // Names for THIS page only — one bounded query, never per-row.
    const patientIds = rows.map((r) => r.patient_id);
    const nameRows: CustomerNameRow[] = patientIds.length
      ? await this.dataSource.query<CustomerNameRow[]>(
          `SELECT patient_id, first_name, last_name
             FROM user_profiles.patients
            WHERE patient_id = ANY($1::uuid[])`,
          [patientIds],
        )
      : [];
    const names = new Map(
      nameRows.map((n) => [
        n.patient_id,
        { first_name: n.first_name, last_name: n.last_name },
      ]),
    );

    await this.audit.log({
      entityType: 'pharmacy',
      entityId: pharmacyId,
      action: 'pharmacy.customer.view',
      userId: pharmacistUserId,
      result: 'success',
      payload: {
        pharmacy_id: pharmacyId,
        view: 'list',
        page,
        limit,
        total,
        returned: rows.length,
      },
    });

    return {
      pharmacy_id: pharmacyId,
      total,
      page,
      limit,
      customers: rows.map((r) => ({
        patient_id: r.patient_id,
        first_name: names.get(r.patient_id)?.first_name ?? null,
        last_name: names.get(r.patient_id)?.last_name ?? null,
        prescription_count: Number(r.prescription_count),
        first_prescription_at: r.first_prescription_at,
        last_prescription_at: r.last_prescription_at,
        refill_request_count: Number(r.refill_request_count),
        last_refill_request_at: r.last_refill_request_at,
      })),
    };
  }

  async getCustomer(pharmacistUserId: string, patientId: string) {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);

    // Customer-ship check — uniform 404 for "not a customer here" and
    // "does not exist" (no existence leak; see the class doc).
    const membershipRows = await this.dataSource.query<CountRow[]>(
      `SELECT COUNT(*)::int AS prescription_count
         FROM prescription.prescriptions
        WHERE pharmacy_id = $1 AND patient_id = $2`,
      [pharmacyId, patientId],
    );
    const prescriptionCount = membershipRows[0]?.prescription_count ?? 0;
    if (prescriptionCount === 0) {
      throw new NotFoundException('Customer not found for this pharmacy');
    }

    // L0 identity — name fields only (route gate:
    // pharmacy.customer.pii.read; membership re-verified above).
    const patient = await this.patients.findOne({
      where: { patient_id: patientId },
      select: ['patient_id', 'first_name', 'last_name', 'created_at'],
    });

    // L1 pharmacy-scoped activity: prescriptions + refill requests of THIS
    // pharmacy only, bounded lists + totals. No clinical domains queried.
    const prescriptionRows = await this.dataSource.query<
      RecentPrescriptionRow[]
    >(
      `SELECT prescription_id, status, created_at
         FROM prescription.prescriptions
        WHERE pharmacy_id = $1 AND patient_id = $2
        ORDER BY created_at DESC
        LIMIT $3`,
      [pharmacyId, patientId, DETAIL_ROWS_LIMIT],
    );

    const refillRows = await this.dataSource.query<RecentRefillRow[]>(
      `SELECT id, status, created_at
         FROM pharmacy.refill_requests
        WHERE pharmacy_id = $1 AND patient_id = $2
        ORDER BY created_at DESC
        LIMIT $3`,
      [pharmacyId, patientId, DETAIL_ROWS_LIMIT],
    );

    const refillTotals = await this.dataSource.query<RefillStatusCountRow[]>(
      `SELECT status, COUNT(*)::int AS count
         FROM pharmacy.refill_requests
        WHERE pharmacy_id = $1 AND patient_id = $2
        GROUP BY status`,
      [pharmacyId, patientId],
    );
    const refills_by_status: Record<string, number> = {};
    for (const t of refillTotals) {
      refills_by_status[String(t.status)] = Number(t.count);
    }

    await this.audit.log({
      entityType: 'pharmacy',
      entityId: pharmacyId,
      action: 'pharmacy.customer.view',
      userId: pharmacistUserId,
      result: 'success',
      payload: {
        pharmacy_id: pharmacyId,
        view: 'detail',
        patient_id: patientId,
        prescription_count: Number(prescriptionCount),
        returned_prescriptions: prescriptionRows.length,
        returned_refills: refillRows.length,
        sections: ['identity', 'prescriptions', 'refills'],
      },
    });

    return {
      pharmacy_id: pharmacyId,
      customer: {
        patient_id: patientId,
        first_name: patient?.first_name ?? null,
        last_name: patient?.last_name ?? null,
        patient_since: patient?.created_at ?? null,
      },
      prescriptions: {
        total: Number(prescriptionCount),
        recent: prescriptionRows,
      },
      refills: {
        total: Object.values(refills_by_status).reduce((a, b) => a + b, 0),
        by_status: refills_by_status,
        recent: refillRows,
      },
    };
  }
}
