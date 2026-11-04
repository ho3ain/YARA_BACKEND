import { Injectable, Optional } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';
import { RlsContextService } from '../../security/services/rls-context.service';

/**
 * OPS-070 (v2 — Pharmacy Phase-1) — the pharmacy workspace dashboard
 * projection.
 *
 * EVERY number is a real, pharmacy-scoped SQL aggregate — the same database
 * the operational pages read. Nothing is defaulted, cached-across-requests,
 * or derived on the client:
 *
 *   - `pharmacy_name` → the real name of the membership-resolved pharmacy
 *                       (header identity — never hard-coded anywhere).
 *   - `refills`       → COUNT(*) GROUP BY status over `pharmacy.refill_requests`
 *                       for THIS pharmacy. Vocabulary EXACTLY the OPS-060
 *                       contract (PENDING|APPROVED|REJECTED|FULFILLED). A
 *                       status with no rows is a QUERY-DERIVED 0.
 *   - `action_center` → derived from the same refill aggregate: what needs
 *                       pharmacist action NOW (pending refills to decide,
 *                       approved refills to hand over). No invented alerts.
 *   - `prescriptions` → one FILTER aggregate over `prescription.prescriptions`
 *                       for THIS pharmacy: today (prescription_date =
 *                       CURRENT_DATE), this week (>= date_trunc('week',
 *                       CURRENT_DATE) — Monday-based, deterministic), total,
 *                       and the status distribution over the EXACT DB-pinned
 *                       CHECK vocabulary (PENDING|ACCEPTED|REJECTED|CONVERTED|
 *                       CANCELLED|EXPIRED|FILLED — the entity's
 *                       CHK_prescription_status_valid; there is NO
 *                       'partially_filled' status in this domain, so none is
 *                       reported).
 *   - `refill_center` → the 5 most recent ACTIONABLE refill requests
 *                       (PENDING|APPROVED — the same two statuses the queue's
 *                       action buttons live on), as a SAFE projection: opaque
 *                       short patient reference (derived from the patient
 *                       UUID — never identity data), medication display name
 *                       when the patient-medication row carries one, request
 *                       date, status. No patient PII, ever.
 *   - `medication_usage` → simple, honest aggregation: the top 5 medications
 *                       by number of DISTINCT prescriptions containing them
 *                       at THIS pharmacy. No trends, no predictions, no
 *                       analytics. `state` distinguishes:
 *                         'ok'                → real rows
 *                         'empty'             → pharmacy has 0 prescriptions
 *                         'insufficient_data' → prescriptions exist but no
 *                                               medication name resolved
 *
 * PRODUCT BOUNDARY (Pharmacy Phase-1): the projection deliberately has NO
 * customers key and NO inventory key — the pharmacy workspace is not a CRM
 * and not a stock-intelligence surface. Those aggregates still exist where
 * they belong operationally (GET /pharmacy/customers page, inventory module);
 * they are simply not dashboard metrics anymore. NO consultations key either
 * (OPS-004 has not enabled consultations).
 *
 * Scope & authorization: the pharmacy comes from the actor's ACTIVE
 * membership via PharmacistContextService (the canonical OPS-012 path,
 * shared with the refill queue and the customer projection). A member whose
 * membership is suspended resolves no active membership and fails closed —
 * exactly like every other pharmacy surface.
 *
 * Performance: exactly FIVE aggregate queries per request (plus the
 * membership lookup) — one per section, no per-row queries, no N+1.
 */

/** Row shape of the refill GROUP BY aggregate. */
interface RefillStatusCountRow {
  status: string;
  count: number;
}

/** Row shape of the prescriptions FILTER aggregate. */
interface PrescriptionAggregateRow {
  total: number;
  today: number;
  this_week: number;
  s_pending: number;
  s_accepted: number;
  s_rejected: number;
  s_converted: number;
  s_cancelled: number;
  s_expired: number;
  s_filled: number;
}

/** Row shape of the medication-usage aggregate. */
interface MedicationUsageRow {
  name: string | null;
  prescriptions_count: number;
}

/** Row shape of the refill-center projection. */
interface RefillCenterRow {
  id: string;
  status: string;
  created_at: Date;
  patient_ref: string;
  medication_name: string | null;
}

interface PharmacyNameRow {
  name: string | null;
}

@Injectable()
export class PharmacyDashboardService {
  constructor(
    private readonly pharmacistContext: PharmacistContextService,
    @InjectRepository(RefillRequest)
    private readonly refillRequestRepo: Repository<RefillRequest>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    /**
     * The refill center joins `medication.patient_medications` for the medication
     * name, and that table is RLS-protected. A pharmacist has no policy branch
     * there — the pharmacy is a party to the refill request, not to the patient's
     * care relationship — so the read runs in the named `medication-worker`
     * operational context, which the policies accept for SELECT only.
     */
    @Optional()
    private readonly rls?: RlsContextService,
  ) {}

  async getDashboard(pharmacistUserId: string): Promise<{
    pharmacy_id: string;
    pharmacy_name: string | null;
    generated_at: string;
    action_center: {
      pending_refills: number;
      approved_refills: number;
    };
    refills: Record<string, number>;
    prescriptions: {
      today: number;
      this_week: number;
      total: number;
      by_status: Record<string, number>;
    };
    refill_center: {
      state: 'ok' | 'empty';
      items: Array<{
        id: string;
        patient_ref: string;
        medication_name: string | null;
        status: string;
        created_at: string;
      }>;
    };
    medication_usage: {
      state: 'ok' | 'empty' | 'insufficient_data';
      items: Array<{ name: string; prescriptions_count: number }>;
    };
  }> {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);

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

    // 2) Pharmacy identity for the header — the REAL row, never hard-coded.
    const pharmacyRows = await this.dataSource.query<PharmacyNameRow[]>(
      `SELECT name FROM pharmacy.pharmacies WHERE pharmacy_id = $1`,
      [pharmacyId],
    );

    // 3) Prescriptions — ONE FILTER aggregate: today / this week / total /
    //    per-status distribution (the EXACT DB CHECK vocabulary).
    const prescriptionRows = await this.dataSource.query<
      PrescriptionAggregateRow[]
    >(
      `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE prescription_date = CURRENT_DATE)::int AS today,
                COUNT(*) FILTER (WHERE prescription_date >= date_trunc('week', CURRENT_DATE))::int AS this_week,
                COUNT(*) FILTER (WHERE status = 'PENDING')::int   AS s_pending,
                COUNT(*) FILTER (WHERE status = 'ACCEPTED')::int  AS s_accepted,
                COUNT(*) FILTER (WHERE status = 'REJECTED')::int  AS s_rejected,
                COUNT(*) FILTER (WHERE status = 'CONVERTED')::int AS s_converted,
                COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS s_cancelled,
                COUNT(*) FILTER (WHERE status = 'EXPIRED')::int   AS s_expired,
                COUNT(*) FILTER (WHERE status = 'FILLED')::int    AS s_filled
           FROM prescription.prescriptions
          WHERE pharmacy_id = $1`,
      [pharmacyId],
    );
    const p = prescriptionRows[0];

    // 4) Refill center — the 5 most recent ACTIONABLE requests (the two
    //    statuses the queue offers actions on), safe projection only.
    const refillCenterSql = `SELECT rr.id,
              rr.status,
              rr.created_at,
              right(replace(rr.patient_id::text, '-', ''), 8) AS patient_ref,
              COALESCE(m.name, pm.custom_name) AS medication_name
         FROM pharmacy.refill_requests rr
         LEFT JOIN medication.patient_medications pm
                ON pm.patient_medication_id = rr.patient_medication_id
         LEFT JOIN medication.medications m
                ON m.medication_id = pm.medication_id
        WHERE rr.pharmacy_id = $1
          AND rr.status IN ('PENDING', 'APPROVED')
        ORDER BY rr.created_at DESC
        LIMIT 5`;
    const refillCenterRows = this.rls
      ? await this.rls.withService('medication-worker', (manager) =>
          manager.query<RefillCenterRow[]>(refillCenterSql, [pharmacyId]),
        )
      : await this.dataSource.query<RefillCenterRow[]>(refillCenterSql, [
          pharmacyId,
        ]);

    // 5) Medication usage — top 5 by DISTINCT prescriptions containing the
    //    medication at THIS pharmacy. Simple aggregation, nothing smarter.
    const medicationRows = await this.dataSource.query<MedicationUsageRow[]>(
      `SELECT COALESCE(m.name, pi.custom_name) AS name,
              COUNT(DISTINCT pi.prescription_id)::int AS prescriptions_count
         FROM prescription.prescription_items pi
         JOIN prescription.prescriptions p
           ON p.prescription_id = pi.prescription_id
         LEFT JOIN medication.medications m
           ON m.medication_id = pi.medication_id
        WHERE p.pharmacy_id = $1
        GROUP BY COALESCE(m.name, pi.custom_name)
       HAVING COALESCE(m.name, pi.custom_name) IS NOT NULL
        ORDER BY prescriptions_count DESC, name ASC
        LIMIT 5`,
      [pharmacyId],
    );

    const prescriptionTotal = Number(p?.total ?? 0);
    const medicationItems = medicationRows
      .filter((row) => row.name !== null)
      .map((row) => ({
        name: row.name as string,
        prescriptions_count: Number(row.prescriptions_count),
      }));

    return {
      pharmacy_id: pharmacyId,
      pharmacy_name: pharmacyRows[0]?.name ?? null,
      generated_at: new Date().toISOString(),
      // Derived from the SAME refill aggregate — real counts only, and the
      // panel owns the routes/labels (backend never encodes frontend routes).
      action_center: {
        pending_refills: refills.PENDING,
        approved_refills: refills.APPROVED,
      },
      refills,
      prescriptions: {
        today: Number(p?.today ?? 0),
        this_week: Number(p?.this_week ?? 0),
        total: prescriptionTotal,
        by_status: {
          PENDING: Number(p?.s_pending ?? 0),
          ACCEPTED: Number(p?.s_accepted ?? 0),
          REJECTED: Number(p?.s_rejected ?? 0),
          CONVERTED: Number(p?.s_converted ?? 0),
          CANCELLED: Number(p?.s_cancelled ?? 0),
          EXPIRED: Number(p?.s_expired ?? 0),
          FILLED: Number(p?.s_filled ?? 0),
        },
      },
      refill_center: {
        // 'empty' is a QUERY-DERIVED zero (the aggregate covered every row);
        // it is never a stand-in for failure — a failure throws (ERROR state
        // is the envelope's job, never a silent 0/empty here).
        state: refillCenterRows.length > 0 ? 'ok' : 'empty',
        items: refillCenterRows.map((row) => ({
          id: row.id,
          patient_ref: row.patient_ref,
          medication_name: row.medication_name ?? null,
          status: row.status,
          created_at: new Date(row.created_at).toISOString(),
        })),
      },
      medication_usage: {
        state:
          medicationItems.length > 0
            ? 'ok'
            : prescriptionTotal === 0
              ? 'empty'
              : 'insufficient_data',
        items: medicationItems,
      },
    };
  }
}
