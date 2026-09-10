# OPS-004 — IMPLEMENTATION REPORT (Phase 0 · Product Decisions Ledger)

> Step: `OPS-004 — Product decisions ledger (blocking decisions, signed off)`
> Status: **OPS-004 COMPLETE — all 22 ledger rows signed off (10 by PO this turn, 12 resolved-by-approved-spec/roadmap)** · 2026-09-10
> Predecessors verified: OPS-001 `8ae61af` · OPS-002 `f5bec55` · OPS-003 `cabfe31` (tree clean, tsc 21, OpenAPI exit 0/0)

## 1. Objective (roadmap)

Turn every blocking question of §C (rows 1–17 + rows 18–22 added in v2.0) into an auditable yes/no answer before Phase 0.5 contracts are written. Classification discipline: RESOLVED-BY-SPEC (approved document already encodes the answer) vs PO-SIGNED (product owner answered this turn via structured Q&A) vs TECHNICAL FOLLOW-UP.

## 2. Method

Each row was traced against the approved spec (`YARA_OPERATIONS_PANEL_V1.md` v2.0), the roadmap, and the repository (controllers/DTOs/guards). Rows already encoded by the approved spec were classified RESOLVED-BY-SPEC with the section cited; genuinely open rows were put to the product owner with evidence-based options (the "پیشنهاد" label marks engineering recommendations — the PO's selection is the decision, not the recommendation).

## 3. The Ledger (auditable — decision · evidence · consequences)

| # | Decision | Class | Evidence / Basis | Implementation consequence (owning step) | Security consequence | Migration consequence | Downstream |
|---|---|---|---|---|---|---|---|
| 1 | **Ticket-first**: each ticket owns one conversation thread | PO-SIGNED | Q&A 2026-09-10; spec §18 model; `chat_conversations` DDL needs subject/status columns (§27-6/7) | OPS-040 models ticket→conversation 1:0..1 | Internal-notes visibility enforced server-side | Phase-4 migration on `communication.*` | OPS-040…047, OPS-050…054 |
| 2 | **One open case per (user, category)** — partial unique | PO-SIGNED | Q&A; pattern precedent: `refill_requests` partial unique on `PENDING` | OPS-040 partial unique index + 409 semantics | Anti-spam still via throttle | Same migration as #1 | OPS-040, OPS-063 (mobile create-ticket UX) |
| 3 | **Reopen allowed from RESOLVED/CLOSED only within 7 days**; afterwards a new ticket | PO-SIGNED | Q&A; lifecycle edges §9.1 | OPS-042 transition table + window check (`resolved_at + 7d`) | Transition guard rejects with stable 400 | Same migration | OPS-042, OPS-052, OPS-063 |
| 4 | Support health-data level: L0/L1 w/ permission+audit; **L2 only with explicit user request / linked ticket + mandatory audit; L3 forbidden by default** | RESOLVED-BY-SPEC | Spec §15 table | OPS-045 customer-context projection + `access_reason` enforcement | Core least-privilege for staff | None | OPS-045, OPS-053, OPS-015 |
| 5 | Admin has **no automatic clinical access**; per-section permission | RESOLVED-BY-SPEC | Spec §0, §8.2 | OPS-032 360° per-section permissions | Prevents role→health-data shortcut | None | OPS-030…034 |
| 6 | Sub-roles are **permissions, not new `UserRole` enum values** | RESOLVED-BY-SPEC | Spec §3 | OPS-011 permission keys (`support.agent`, `support.supervisor`, …) | Avoids enum-role inflation gaps | Phase-1 permission tables | OPS-011, OPS-054, OPS-062 |
| 7 | **SLA out of V1** until working-hours policy is decided | PO-SIGNED (confirms spec §29) | Spec §29 V1-خارج | Ticket model stays event-based (`first_response_at`-friendly); no timers | No fake punctuality claims | None | OPS-040/042 design note; policy at OPS-040+ product track |
| 8 | **Attachments out of V1** — architecture contract only; no attachment UI until real infra | PO-SIGNED | Q&A; spec §29D (architecture-ready ≠ built) | OPS-047 decides nothing to implement; §29D contract governs future | No uncontrolled upload surface enters V1 | None | OPS-047 note; future attachments step |
| 9 | **Polling/invalidation** (no realtime) | RESOLVED-BY-SPEC | Spec §29 (0 socket infra) | OPS-024 query layer only | No WebSocket surface to guard | None | OPS-024 |
| 10 | **KB = content-platform content type** — one source for mobile + panel + agent | PO-SIGNED | Q&A; spec §9.3 options | OPS-050 builds KB on content lifecycle/taxonomy; mobile `FAQAccordion` hard-code replaced by same API | Same authz as content reader | None (content platform exists) | OPS-050, OPS-063, patientApp sync |
| 11 | **`organization_member` (org,user)** — no parallel entity; branch-column idea dropped | RESOLVED-BY-SPEC | Spec §5 model | OPS-012 org model; OPS-062 staff UX | Membership-based access replaces owner-only scoping (fixes §27-8/10) | Phase-1/6 migrations | OPS-012, OPS-060…062, OPS-070…072 |
| 12 | **Consultation DEFERRED** — only if backend ever builds it | PO-SIGNED | Q&A; spec §28/§11 | No model/UI in V1 | No fake booking surface | None | none (documented §28) |
| 13 | **`user_profiles.doctors` required** (license/specialty/verification, mirror of pharmacists) | RESOLVED-BY-SPEC | Spec §8.3, §11; repo: only caregiver/patient/pharmacist profiles exist | OPS-013 creates it | Doctor profile gate for professional trust | Phase-1/6 migration | OPS-013, OPS-080…083 |
| 14 | **Panel tokens: localStorage with documented risk** (V1); httpOnly migration is a later decision | PO-SIGNED | Q&A; spec §16-4 risk framing | OPS-022 client keeps localStorage + explicit risk doc in panel security notes | Documented XSS exposure trade-off; no false claims of httpOnly safety | None | OPS-022, OPS-122 |
| 15 | **Erase = anonymize support history** (keep ticket/message skeleton + audit; strip PII) | PO-SIGNED | Q&A; spec §15 erase alignment (`accountErase` keeps `MedicalAuditLog`) | OPS-121 implements anonymize over tickets/messages | Audit trail survives erasure; no PII residue | Phase-12 behavior on support tables | OPS-121, OPS-063 (mobile deletion copy sync) |
| 16 | **Panel = TypeScript + one shared design system** | RESOLVED-BY-SPEC | Spec §6 | OPS-020…025 TS migration + design tokens | Eliminates the MUI/Tailwind split (§6 evidence) | None | OPS-025 |
| 17 | **Pharmacy customer = ≥1 prescription at the pharmacy** (`prescriptions.pharmacy_id`); refill = activity signal, not membership | PO-SIGNED | Q&A; existing scoping columns | OPS-061 customer projection; OPS-070 dashboard counts | No global customer listing for pharmacists | None (derivable today) | OPS-061, OPS-070…072 |
| 18 | Operational-policy infrastructure separate from V1 policies; **no SLA timers** until hours policy | PO-SIGNED (confirms v2.0 default) | Roadmap §B2-E; spec §29C | OPS-009 contract locks the boundary | No invented punctuality/escalation | None | OPS-040+ |
| 19 | **Observability stack out of V1** | PO-SIGNED | Roadmap row 19 | OPS-008 locks conceptual boundary only | No fake dashboards/metrics | None | Phase-12 |
| 20 | Feature-flag **mechanism decided later**; principles locked (server-side enforcement; UI flag ≠ security) | PO-SIGNED | Roadmap row 20; spec §29F | OPS-009 contract records direction | Prevents UI-only "security flags" | None | later |
| 21 | **RPO/RTO + DR test program = later ops/product decision**; architecture requirements locked | PO-SIGNED | Roadmap row 21; spec §29H | No invented numbers anywhere | Continuity honesty | None | OPS-120…123 |
| 22 | **Business Analytics NOT in V1** | PO-SIGNED | Roadmap row 22; spec §29E | OPS-102 = operational analytics only | No fabricated KPIs | None | Phase 10 |
| 23 | **Refill lifecycle (OPS-060)**: `APPROVED → REJECTED` allowed ONLY before FULFILLED, with a REQUIRED reason; `FULFILLED` terminal & irreversible (attempts → 409); `REJECTED` terminal (no re-approve absent an explicit contract change); ALL transitions only via `RefillStateMachine` with atomic gated UPDATE; vocabulary stays the locked four states (PENDING\|APPROVED\|REJECTED\|FULFILLED — NO INFO_REQUESTED/READY); `pharmacy.refill.reject` audit carries actor, refill, reason (verbatim — owner-directed exception to the note-length-only rule, disclosed), timestamp | PO-SIGNED | Q&A 2026-09-11 (owner); Phase-6 OPS-060 | `RefillStateMachineService` + rewritten `RefillManagementService` + migration `1794000000000-RefillLifecycle` (CHECK + composite index); reject reason REQUIRED by contract (400 REFILL_REJECT_REASON_REQUIRED; legacy `note` alias accepted) | No status mutation outside the machine; race loser always 409 REFILL_CHANGED; membership-scoped (deprecated `Pharmacist.pharmacy_id` never a boundary) | Additive: CHECK `ck_refill_requests_status` + `ix_refill_requests_pharmacy_status_created`; verified up/down/up | OPS-060, mobile `/medication/my/refill-requests` (vocab unchanged), OPS-070 dashboard counts |

## 4. Classification totals

**PO-SIGNED this turn: 11 rows** (1, 2, 3, 7, 8, 10, 12, 14, 15, 17 + the 18–22 confirmation batch counted once each: 18, 19, 20, 21, 22 → 15 rows signed) · **RESOLVED-BY-SPEC: 7 rows** (4, 5, 6, 9, 11, 13, 16). Total = 22/22 rows with a recorded, auditable answer. **DECISION_REQUIRED remaining: 0.**

**Addendum 2026-09-11 (Phase 6):** row 23 added — OPS-060 refill lifecycle decision signed by the owner this session. Disclosed: the REJECT audit payload carries the pharmacist-entered rejection reason verbatim (bounded 1000 chars, operational text, no patient PII) per explicit owner instruction; approve/fulfill notes remain length-only.

## 5. Sync impact — salamat_patientApp (explicit per the platform rule "mobile must stay in sync")

No mobile code changes in Phase 0/0.5 (contracts only). Mobile-visible consequences recorded for their owning steps: OTP auth routes are already documented in OpenAPI (OPS-003); KB single-source will replace `FAQAccordion` hard-code (OPS-050/OPS-063); 7-day reopen window shapes the mobile ticket screen (OPS-063); erase→anonymize shapes the mobile deletion copy (OPS-121/OPS-063); delivery-state vocabulary (OPS-008) must be adopted by mobile notification rendering when panel-side states appear; nothing in the mobile repo is modified by OPS-004–009.

## 6. Gates

No code changed (ledger + documents only): `tsc` = 21 (unchanged) · `openapi:check` = exit 0, Undocumented 0, mismatches 0 (unchanged) · jest full-run deferred to the OPS-009 cross-phase gate (no source delta since `cabfe31` where it was 637/80/717). Tree contains only new docs.

## 7. Status / Next

**OPS-004 COMPLETE** — Phase 0.5 (OPS-005…009) is unblocked: none of the signed decisions blocks the architecture-contract steps (they feed them). OPS-005 starts next per this turn's authorization.
