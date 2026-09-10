# OPS-008 — OPERATIONAL CONTRACTS (Phase 0.5 · v1.0 · 2026-09-10)
### Workflow pattern · Audit contract · Observability boundary · Notification delivery architecture

> Roadmap step: **OPS-008** (covers axes 2, 8, 9, 14). DECIDE + CONTRACT; no code.
> Companion report: `OPS-008-IMPLEMENTATION-REPORT.md`.

---

## A. Shared Workflow pattern (locked)

```
Entity → State → Allowed Transition → Actor → Permission → Policy → Validation → Mutation → Audit → Notification → Result
```

1. **Domain ownership:** each domain defines its OWN states and transition table; the platform provides the common shape + primitives, never a universal state machine.
2. **Exemplar (repo truth):** `PrescriptionStateMachineService.assertTransition` — atomic `UPDATE … WHERE id = :id AND status = :current` (race-safe, two-operator-proof). Every new workflow MUST implement transitions this way; "read-then-write" transitions are a defect class (the refill violation, spec §27-9, is repaired by OPS-060 exactly on this pattern).
3. **V1 workflow inventory (owners):** Support Ticket (OPS-042; states include signed decisions #1/#3: reopen edge RESOLVED/CLOSED→OPEN only within 7 days) · Refill (OPS-060; `Request → Review → Accept|Reject|Request info → Ready → Complete` target pending backward-compatible transition additions) · Content Publishing (EXISTS: draft→ready→approved→scheduled→published→archived + scheduler) · Staff Membership (OPS-007 lifecycle) · Connection Request (EXISTS: pending/accepted/rejected/expired/revoked + expiry) · Escalation (**flag + ownership transfer, not a state** — a ticket stays in its state while carrying an escalation flag + reason + new owner) · Doctor workflow (OPS-083, policy-guarded actions).
4. Every transition passes the full OPS-006 chain and emits: audit record (§B) + domain notification event (§D) inside the same transactional boundary as the mutation.

---

## B. Audit contract (locked — extends spec §14 items 1–9)

**Every audit record must carry (target fields):**

| Field | Content | Source today |
|---|---|---|
| WHO | actor account id + **actor_type** (`patient`/`staff`/`professional`/`system`) | JWT + role (actor_type derived, stored) |
| WHAT | action code (`entity.action`, e.g. `ticket.assigned`, `health.context.view`) | AuditService.action |
| WHEN | timestamp (tz-aware) | `created_at` |
| TARGET | entity_type + entity_id (+ patient/subject where applicable) | existing columns |
| RESULT | success / deny(403) / fail — denials ARE audited for sensitive scopes | new (contract) |
| CONTEXT | request context summary (e.g. ticket link, share-code redemption attempt) | new |
| ORGANIZATION | owning org scope at action time | new (OPS-012) |
| ACCESS LEVEL | L0–L4 for data touches | spec §15 |
| REASON | `access_reason` (mandatory for L2+ reads) | spec §15 |
| CORRELATION ID | `RequestIdMiddleware` value (joins logs+responses) | EXISTS |
| IP / USER AGENT | client context | existing request |
| BEFORE / AFTER | payload delta for mutations where meaningful (PII-filtered) | new (contract) |

**Binding rules:**
1. **View-audit:** every sensitive read (L2+) writes a `*.view` record: resource, actor, reason, policy decision, result — "who SAW what" must be provable (today 0 such records — the gap OPS-033/OPS-045 close).
2. **Transactionality:** audit writes for mutations bind to the SAME transaction as the mutation (exemplar: content services writing via the active `manager`). Fire-and-forget audit is acceptable ONLY for best-effort reads logging, never mutations.
3. **No fake records:** no no-op logging to satisfy UI; empty/failed actions are recorded as failures, not successes.
4. **Retention:** explicitly deferred (OPS-121; signed default posture — no invented periods).
5. **Privacy:** payloads never include raw secrets/tokens/full PII beyond what the audit purpose requires (masking rule per §16-9 exemplar).
6. **Audit Center ≠ Observability** (spec §14): audit answers "who did what to which business data"; it is the record source for the future Security Center, which is a review experience, never an enforcement path.

---

## C. Observability boundary (locked — target, NOT existing)

- **Exists today:** `RequestIdMiddleware` correlation + limited logs + BullMQ/queue surface. **Does NOT exist:** metrics, traces, dashboards, alerting — must never be claimed (spec §14A; signed decision #19: stack out of V1).
- **Target coverage (locked vocabulary for Phase 12):** structured logs · metrics · traces · end-to-end correlation ids · API latency · error rates · queue/job health · scheduler health · notification delivery health (from §D attempt data) · DB health · external provider health · failed workflows (workflow result field, §A).
- **Four-way separation (never blur):** Audit (§B — business record) ≠ Operational Observability (system health) ≠ Product Analytics (feature usage; spec §29E-2) ≠ Business Analytics (org/KPI; signed decision #22 — not in V1). Logs are NOT audit; health data never enters ordinary logs (§16-9 masking exemplar is the pattern).

---

## D. Notification delivery architecture (locked)

```
Event → Notification Policy → Audience → Channel Selection → Provider → Delivery State → Retry → Reconciliation → Audit/Metrics
```

- **Truthful delivery-state vocabulary (mandatory everywhere, panel + API + mobile when rendered):**
  `ACCEPTED` (queued) · `SENT` (handed to provider) · `DELIVERED` (provider/OS-confirmed) · `FAILED` · `UNKNOWN` · `PROVIDER_NOT_CONFIGURED`.
  A simulated provider result is ACCEPTED, never DELIVERED; a channel without a real provider renders as `PROVIDER_NOT_CONFIGURED`, never as success.
- **Channel truth (current, verified):** in_app REAL (table + API + mobile consumption); push/email/sms = abstraction stubs returning simulated ACCEPTED; one REAL email transport exists (`progress/mail/smtp-mail.transport.ts`) which Support delivery (OPS-100) must reuse instead of the stub. No channel may claim a state its provider cannot produce.
- **Retry/reconciliation:** owned by the existing subsystem (attempt records, dedup, rate limiter, reconciliation sweep, failure handler — 21 services verified in OPS-005). New event types (e.g. `SUPPORT`) follow the spec's schema-aware path (CHECK constraint on `notification` documented in §13).
- **Scope guard:** no provider integration, no new channel, and no delivery claims happen in Phase 0.5 (OPS-100 owns real email + honest states).

## E. Sync impact

- Panel: renders §D states truthfully (OPS-100+ screens); consumes §B audit via OPS-033 Center.
- `salamat_patientApp`: **no change now.** When panel-visible delivery states or support events ship, mobile adopts the SAME vocabulary through its existing notification rendering — recorded here as the sync obligation; enforced by the OpenAPI/contract gates at those steps.

## F. Gate

Consistency vs OPS-005 (capabilities 7/8/10/11) and OPS-006 (chain link 10): verified; repo exemplars cited; no code delta; joint final gate at OPS-009.
