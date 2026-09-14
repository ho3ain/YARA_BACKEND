# OPS-113 — Query performance & index evidence (Phase 11)

**Environment:** local sandbox, PostgreSQL 17.11, dedicated database `salamat_perf`
(migrations 1:1 with the shipped chain — 37 before, 38 after this OPS), Node 20,
no other load. **Local validation target (engineering gate only, NOT a production
SLA): every page-1 Operations list query p95 < 50 ms at 100k rows.**

> **Production performance has not been tested.**

## Dataset (deterministic seeds, dedicated DB — dev DB untouched)

| table | rows |
|---|---|
| communication.chat_conversations (support tickets) | 100 000 |
| audit.medical_audit_log | 100 000 |
| prescription.prescriptions (40k pharmacy A + 20k B) | 60 000 |
| pharmacy.refill_requests (6k A + 2k B, status mix) | 8 000 |
| user_profiles.patients / auth.users (perf-cust) | 5 000 |
| connections (doctor↔patient, active) | 100 |

## Query inventory (actual shipped SQL paths)

| # | endpoint | service | shape |
|---|---|---|---|
| Q1 | GET /support/tickets | support-ticket-queries.service | org+type+status filter, ORDER updated_at DESC, id DESC, LIMIT 20 + `getManyAndCount` COUNT |
| Q2 | GET /admin/audit | admin-audit.service | entity_type/action/actor/from/to filters, ORDER created_at DESC, id ASC, LIMIT + COUNT |
| Q3 | GET /pharmacy/customers | pharmacyCustomer.service | COUNT DISTINCT + per-patient aggregate (page of 50) + names by `ANY($1::uuid[])` |
| Q4 | GET /pharmacist/refills | refillManagement.service | pharmacy_id (+status) LEFT JOIN patient_medications ORDER created_at DESC, **no LIMIT (shipped behavior)** |
| Q5 | GET /doctor/patients | doctorPatients.service | connections by acceptor+type+status ORDER created_at DESC LIMIT + COUNT |

## Roadmap candidates vs evidence

| candidate | status at baseline | evidence | decision |
|---|---|---|---|
| `audit(entity_type, created_at)` | **already exists** (`ix_audit_entity_type_created_at`) | Q2 uses it: backward index scan + incremental sort, 0.18 ms page-1 | no change |
| `support(status, updated_at)` | **already exists** (`IX_support_conversations_status_updated`) | NOT used by the shipped inbox at 100k (37% selectivity status filter, non-selective org) — planner seq-scans | no change (kept) |
| `prescriptions(pharmacy_id, patient_id)` | missing (only single-column `pharmacy_id`) | detail query already 0.04–0.12 ms via the patient_id index (per-patient rows are few); COUNT DISTINCT improves 7.4→5.0 ms; the actually slowest query (per-patient page aggregate, 13.5 ms) does **not** improve with any composite variant | **rejected** — evidence does not justify another index on the highest-churn prescription table |

## Measured results (EXPLAIN (ANALYZE, BUFFERS), warm, best-of-3)

| query | before | after | plan after |
|---|---|---|---|
| Q1a inbox page-1 (default sort) | 25.9 ms (parallel seq scan 100k + sort) | **0.05–0.28 ms** | index scan `ix_support_conversations_org_updated_at`, stops after LIMIT |
| Q1b inbox page-1 + status IN | 22.5 ms | **0.048 ms** | same index (no extra status index needed) |
| Q1c inbox COUNT(*) | 20.0 ms | 21.6 ms (unchanged) | seq scan — inherent to `getManyAndCount` totals on a non-selective org filter; documented, not changed (proof phase, no behavior change) |
| Q2a audit page-1 | 0.18 ms | unchanged | existing index used |
| Q3a customers COUNT DISTINCT | 11.7 ms | 11.7 ms | existing pharmacy_id index |
| Q3b customers page aggregate | 13.9 ms | 13.5 ms | seq + aggregate (grouped top-N by MAX(created_at); composite variants rejected above) |
| Q3c refill side aggregate | 3.1 ms | unchanged | small scoped set |
| Q4 refill queue | 2.0 ms | unchanged | bitmap over `ix_refill_requests_pharmacy_status_created` (existing, used) |
| Q5a doctor patients page-1 | 0.37 ms | unchanged | seq over connections justified at 100 rows |
| Q5b doctor patients COUNT | 0.06 ms | unchanged | — |

All measured p95 values are far below the 50 ms local target after the one
added index; the only ≥ 20 ms paths (inbox COUNT, customers aggregate) are
documented observations.

## Query counts / N+1 (source-verified)

- support inbox: **2** queries (page + total) — `getManyAndCount`
- admin audit: **2** queries (page + total)
- pharmacy customers: **3** bounded queries (total, page aggregate, names for
  THIS page via `ANY($1::uuid[])` — the service's own comment: "one bounded
  query, never per-row")
- refill queue: **2** queries (pharmacy context + list); the list is unpaginated
  by shipped contract — recorded as an observation for a future phase, not
  changed here
- doctor patients: **2** queries (page + total)

No N+1 pattern found in any inventoried path.

## Index change (the only one)

`1795000000000-SupportInboxOrgUpdatedIndex` — index-only migration:

```
CREATE INDEX IF NOT EXISTS ix_support_conversations_org_updated_at
  ON communication.chat_conversations (organization_id, updated_at DESC);
```

- up run on `salamat_perf`: index exists ✅ (38/38 migrations)
- down (revert): index dropped ✅
- up again: index recreated ✅
- no duplicate of any existing index (verified against pg_indexes before/after)

## Percentiles at 100k rows (local, warm cache, 3 runs each)

p50/p95/p99 for the changed path (Q1a): 0.06 / 0.28 / 0.28 ms after
(25.9 ms constant before). Other paths: see table above (single-digit to
low-teens ms).

> **Production performance has not been tested.**
