# PHASE 8 — DOCTOR WORKSPACE — IMPLEMENTATION REPORT

> Repos: `salamat_backend` · `salamat_panel` (· `salamat_patientApp` untouched)
> Date: 2026-09-14 · Protocol: sequential OPS-080→081→082→083, per-OPS gate + STOP
> **VERDICT: `PHASE 8 COMPLETE WITH DEFERRED ITEMS`**

---

## §1 — Verdict & executive summary

- **OPS-080 (doctor shell + profile)** — DELIVERED (backend e2e 6/6 + panel).
- **OPS-081 (relationship-scoped patients)** — DELIVERED (backend e2e 9/9 + panel; additive permission migration up/down/up).
- **OPS-082 (doctor↔patient messaging on the ONE conversation model)** — DELIVERED (backend e2e matrix 10/10 + panel; additive CHECK-widening migration).
- **OPS-083 (doctor plan-write)** — **DEFERRED** (safety gate: no signed V1 approval — see §23 and `docs/ops/OPS-083-DEFERRED.md`).
- All work server-side-authorized, zero DEV_MODE/mock/localStorage, zero parallel models/tables/controllers, Persian RTL panel UI, per-OPS independent commits with the exact mandated messages.

## §2 — Rules of engagement honored

Evidence-first (every claim verified in repo/DB) · source code over docs · no web research · minimal safe change · never silenced lint · never deleted/weakened tests · no invented contracts or fake data · severity honesty · git safety (no reset --hard, no history rewrite) · gate categories PASS/FAIL/BLOCKED_ENVIRONMENT/CONTRACT_UNKNOWN/NOT_RUN · exact repo commands · no dependency upgrades.

## §3 — Baselines (pre-existing reference)

- **Backend unit:** 75F / 3S / 947P (Phase-7 fail-set — re-verified identical this phase; see §22).
- **tsc --noEmit:** 21 pre-existing errors (all in `*.spec.ts` + `scripts/build-openapi-spec.ts`) — restored to exactly 21 after this phase's work (§21).
- **OpenAPI:** 0 errors / 269 warnings (warnings pre-existing) · validate-paths clean.
- **Panel:** 246/246 tests · lint 0 · build 0 (post-OPS-082).
- **e2e (this restored environment):** 4 suites + migration-baseline fail identically at the Phase-7 head `1f98d97` — proven by worktree run (§25). NOT caused by Phase 8.

## §4 — Preflight evidence

- Sandbox was reset between turns: `node_modules` (both repos), PostgreSQL, Redis and apt packages were re-installed from scratch (`npm ci` ×2; postgresql-17 + redis-server via apt; role `migrator` + DB `salamat_preflight` recreated; **37/37 migrations executed; 18 platform schemas + public verified**).
- Worktrees/heads at start: backend `d98e1e9` (OPS-082), panel `8031558` (OPS-082) — both pushed in the previous turn; trees clean.

## §5 — OPS-080 delivery & gates

- Backend e2e `test/doctor-profile.e2e-spec.ts` (real HTTP + PG): own-profile 200 with license + verification chip data; payload contains NO `specialty` (key AND lowercase JSON dump); PATCH-smuggled `verification_status`/`verified_at` stripped → DB stays PENDING/NULL; Doctor B reading Doctor A's profile → 403 `FORBIDDEN` with no license leak; patient role 403; anon 401. **6/6 PASS.**
- Lint debt from the e2e-gate commit cleared: `npx eslint --fix` → 0 errors; e2e re-run green; follow-up commit `a885b20` (`feat(doctor): OPS-080 e2e lint pass`).
- Panel: `DoctorProfilePage` (read-only verification Chip, truthful specialty-omission note, 404-state text truthful — first save creates the profile via backend UPSERT), `DoctorDashboardPage`, `doctorApi` + hooks + `queryKeys.doctorProfile`, router `/doctor` + `/doctor/profile`, sidebar entries. Page tests 6/6.

## §6 — OPS-081 backend delivery

- Migration `1793000000000-DoctorWorkspacePermissions` (additive `doctor.patients.view` + role grant; **up → down → up verified on real DB**, grant count asserted).
- `DoctorPatientsService`: list strictly from live `connections` rows (`type='doctor'`, `acceptor_account_id=actor`, `target_person_id=patient`, `status='active'`), server pagination; overview through the ONE `AuthorizationPolicyService.requireView` with the doctor connection type pinned — minimum projection (L0 identity + relationship metadata + ONE L1 aggregate: medication-plan total via `patient_medications` join).
- Controller: `@Roles(doctor)` + `@Permissions('doctor.patients.view')` (PermissionGuard resolves grants per request — suspension/revocation applies on the next call).

## §7 — OPS-081 policy tightening (backward-compatible)

- `HealthViewRequest` gained an OPTIONAL `connectionType` pin: when set, the active connection must ALSO match the type; when omitted, behavior is byte-for-byte the pre-OPS-081 semantics. AuthorizationPolicyService unit spec 9/9 unchanged.

## §8 — OPS-081 e2e matrix (relationship isolation)

`test/doctor-patients.e2e-spec.ts` — **9/9 PASS (suite-level PASS)**: CASE A no-connection → empty list + denied overview (`HEALTH_ACCESS_DENIED`/`NO_ACTIVE_CONNECTION`); CASE B exact own-patients + allowed view with EXACTLY ONE allowed `health.view` audit per attempt; CASE C cross-doctor 403 both directions + server-scoped list; CASE D revoke → next read denied (no cache); CASE E arbitrary UUID → canonical non-disclosing 403; CASE F A∩B = exactly the co-connected patient; audit honesty (denials never write `allowed` rows, denials ARE audited); permission gate 403 `PERMISSION_DENIED` without the route permission; 401 anon.

## §9 — OPS-081 panel delivery

- `DoctorPatientsPage` (server-side pagination; NO client filtering over partial pages; NO invented columns — «پایبندی/آخرین فعالیت/follow-up» deliberately absent since the fields do not exist in the model), truthful empty/error states.
- `DoctorPatientOverviewPage` (minimum projection; 403 renders the identical non-disclosing «not connected» message for never-connected AND revoked).
- Router `/doctor/patients` + `/doctor/patients/:id` behind `RequireRole(doctor)` + `RequirePermission('doctor.patients.view')`; sidebar «بیماران من»; 13 page tests.

## §10 — OPS-082 backend delivery (ONE conversation model)

- NO `doctor_*` tables/controllers/idempotency. Migration `1793000000001-DoctorConversationFoundation`: additive CHECK widening — conversation `type` += `doctor_patient`, message `author_role` += `DOCTOR` (both CHECK-swaps; entity vocabularies kept in lockstep; down() guarded against data loss); permissions `doctor.conversation.read`/`doctor.conversation.send` → role doctor; 3 in-app notification templates. Up/down verified on real DB (down exercised via guard construction and up re-applied).
- `POST /support/tickets/doctor-threads`: principal-scoped Idempotency-Key REQUIRED; role must be DOCTOR (admins do NOT inherit); live `doctor.conversation.send`; patient must be CURRENTLY connected (server-derived); ONE active thread per (doctor,patient) — re-open returns the SAME conversation; ApiIdempotencyKey row commits in the SAME transaction (OPS-047 pattern); success audit `doctor.conversation.created`; patient notified via the truthful in-app creator.

## §11 — OPS-082 policy layer semantics

- `DoctorConversationPolicy` gates ALL `doctor_patient` threads: support staff → 404 (identical to unknown id — never inbox material); patient side reads own history by relationship, reply requires the STILL-active connection; doctor side = live connection + live workspace permission; suspended accounts fail closed (live status check); every denial = exactly one `doctor.conversation.access_denied` audit row (ids + stable reason only, never content); **INTERNAL is structurally impossible** on doctor_patient threads (reject-before-note path; nothing INTERNAL can ever reach the patient because nothing INTERNAL exists there).
- `SupportAccessPolicyService.decide()` gained a fail-closed backstop: `doctor_patient` never takes the support decision path.

## §12 — OPS-082 e2e matrix (1–10)

`test/doctor-messaging.e2e-spec.ts` — **10/10 PASS (suite-level PASS)**: ① open 201 + patient notified + idempotent re-open same id; ② no connection → canonical 403 both probes; ③ author_role=DOCTOR server-derived + idempotency exactly-once (no duplicate row) + same-key-different-content → 409; ④ INTERNAL denied (403 `DOCTOR_CONVERSATION_INTERNAL_FORBIDDEN`) and NO INTERNAL row persists; ⑤ patient reads (never INTERNAL) + replies as CUSTOMER + doctor notified (correct recipient); ⑥ SUPPORT cannot read (404) + thread absent from staff inbox (with `type` filter); ⑦ ADMIN: open 403 + read 404 (no inherited capability); ⑧ PHARMACIST/unrelated DOCTOR → non-disclosing 404; ⑨ connection revoked → next read AND send denied immediately (patient keeps own history, cannot send); ⑩ suspended doctor denied live via old token + exactly one deny-audit row per denied call.

## §13 — OPS-082 panel delivery

- Same ONE client surface: `useSupportTickets` with the contracted `type` narrowing filter (added to `buildTicketListParams`), `useTicketMessages`, `useSendTicketMessage`; doctor workspace facade `openDoctorThread` (wire path = the ONE route) + `useOpenDoctorThread`/`useDoctorThreads`.
- `DoctorMessagesPage` (server-scoped list, idempotent open with per-logical-attempt key, truthful empty/403/error states) + `DoctorThreadPage` (oldest-first render, send visibility=CUSTOMER always, per-logical-attempt Idempotency-Key, retry-safety copy).
- Router `/doctor/messages` + `/doctor/messages/:conversationId` behind `RequirePermission('doctor.conversation.read')`; sidebar «گفتگوها»; **the OPS-080 dashboard dead links are now wired** (dead-affordance debt cleared); 7 page tests.

## §14 — Role × surface matrix (proven)

| Surface | ADMIN | SUPPORT | PHARMACIST | DOCTOR | PATIENT |
|---|---|---|---|---|---|
| `GET/PATCH /doctor/profile/me` | — | — | — | own only (e2e) | 403 (e2e) |
| `GET /doctor/patients` (+overview) | — | — | — | own connections only (e2e A–F) | 403 (e2e) |
| open doctor thread | 403 (e2e ⑦) | — | — | own connected only (e2e ②) | — |
| read doctor thread | 404 (e2e ⑦) | 404 (e2e ⑥) | 404 (e2e ⑧) | own (e2e ⑤⑨) | own (e2e ⑤⑨) |
| send in doctor thread | — | — (never author) | — | DOCTOR role (e2e ③) | CUSTOMER role (e2e ⑤) |
| INTERNAL note on doctor thread | structurally impossible (e2e ④) | structurally impossible | — | rejected (e2e ④) | — |
| support inbox visibility of doctor threads | n/a | NEVER (e2e ⑥) | n/a | own list only | own list only |

## §15 — Security & isolation proofs

Cross-doctor ∅-intersection (A∩B exactly the co-connected Z) · revoke → immediate denial on every surface (patients list, overview, thread read/send) · suspended doctor denied live with old token · route permission resolved per request (grant deletion → 403 on next call, no logout) · non-disclosure: foreign actors receive 404/thread-hidden everywhere; 403 texts identical for never-connected vs revoked · no client ownership parameters anywhere (server-derived scope only) · no doctor_id/patient_id trust.

## §16 — Minimization (OPS-015 policy)

List = L0 identity + relationship metadata. Overview = L0 + relationship + ONE L1 aggregate (medication-plan total). Messaging metadata only (subject, seq, roles, timestamps). No measurements/symptoms/notes/adherence/org data; no L2+/L3; roadmap-referenced non-existent fields (last activity, adherence band, follow-up) NOT invented.

## §17 — Audit honesty

`health.view` on EVERY policy decision (allowed AND denied) — count == views (asserted in e2e) · one row per logical event (no double-audit; same-transaction pattern where the audit must be all-or-nothing) · payloads carry ids/reasons/lengths only — never message content, never license, never peer identity on cross denials · deny paths audited with stable machine-readable reasons.

## §18 — Notifications truthfulness

Only the existing `NotificationCreatorService` + seeded in-app templates (no new providers, no fake ACCEPTED delivery states) · recipient is the OTHER party, server-derived (doctor→patient, patient→thread's doctor) · per-logical-event idempotency keys backed by the partial-unique index · suspended/inactive recipients skipped · failures never fail the mutation (best-effort, logged).

## §19 — Idempotency semantics

Open-thread + message create both REQUIRE `Idempotency-Key` · same principal+key+payload replays the same response · same key different payload → 409 · conversation-scoped message dedupe (sha256) with unique-index backstop and loser-re-read conflict semantics (proven by e2e: no duplicate rows) · idempotency records commit in the SAME transaction as the mutation.

## §20 — OpenAPI validation

`openapi:lint` = **0 errors** (269 pre-existing warnings) · `openapi:validate-paths` = **clean (0 undocumented, 0 mismatches)** · new documented paths: `GET /doctor/patients`, `GET /doctor/patients/{patientId}/overview`, `POST /support/tickets/doctor-threads` (+ `type` query filter on `GET /support/tickets`) · panel snapshot re-synced; panel apiContract parity test green.

## §21 — Build / lint / type (exact final numbers)

| Gate | Backend | Panel |
|---|---|---|
| tsc --noEmit | **21 errors = Phase-7 baseline exactly** (all pre-existing spec/build-openapi files; 6 transient signature-drift errors in support unit specs + 1 e2e cast were FIXED, not silenced) | n/a (CRA) |
| eslint (no-fix, changed scope) | 0 errors | **0 problems** |
| npm run build | OK | **OK** |
| `npm run lint` (fix-bearing) | NOT used as a gate (known --fix-bearing; the 323-file sweep it caused was fully reverted; only in-scope files were fixed) | n/a |

## §22 — Test inventories (exact)

- **Backend unit:** 1025 tests = **947P / 75F / 3S** — fail-set IDENTICAL to the Phase-7 baseline (medication/refill/content/account mock-drift pre-existing; none in doctor/support flows: support module 120/120, entities 8/8).
- **Backend e2e (DB-backed, this environment):** 11 suites excluding `migration-baseline` → **7 PASS suites / 59P / 62F** — the 4 failing suites fail IDENTICALLY at the Phase-7 head (see §25). Doctor suites: **3/3 suites PASS, 25/25 tests** (profile 6, patients 9, messaging 10).
- **`migration-baseline` (standalone-by-design):** pre-existing stale registry (`EXPECTED_MIGRATIONS = 15` vs 32 at Phase-7 head / 37 now) + requires an EMPTY database and rebuilds it mid-run — cannot run inside the parallel suite; untouched per minimal-change discipline (§25).
- **Panel:** **246/246** (doctor pages 20) · lint 0 · build 0.

## §23 — OPS-083 safety-gate evaluation → DEFERRED

Exhaustive fresh evidence (full detail in `docs/ops/OPS-083-DEFERRED.md`): the signed OPS-004 decision ledger (22 rows + addendum 23) contains **no** plan-write approval (row 13 = profile table only; row 23 = the only signed extra write-decision, refill); spec L143 «بدون policy صریح، تغییر درمان ممکن نیست»; repo inventory: 0 plan-write routes/DTOs/permissions/OpenAPI paths; the only `doctor.*` permissions are profile.manage / patients.view / conversation.read+send. Roadmap risk line is decisive: «اگر محصول V1 نکرد → DEFERRED و بدون UI». ⇒ **DEFERRED, zero code delta, no UI/endpoint/fields/permissions**, with the locked implementation path documented for the day an owner signature exists.

## §24 — Deviations & their resolutions (all closed)

1. **e2e teardown FK bug (MINE, fixed):** `seedDoctor` in doctor-patients/messaging did not capture `doctor_id` (messaging pushed `user_id` into the doctor-id list) → teardown left `user_profiles.doctors` rows → `fk_doctors_user` on user cleanup. Fixed with `RETURNING doctor_id` + correct list; standalone re-run now **suite-level PASS** (earlier greps had only counted tests, masking suite-level teardown failures — gate protocol corrected).
2. **Seed namespace isolation (MINE, fixed):** doctor suites moved to `@verify-doctor.local` so the pre-existing broad `%@verify.local` wipe in `content-platform`'s teardown can never interact with doctor rows.
3. **Support unit-spec constructor drift (MINE, fixed):** 5 arg-count errors after the policy-layer wiring fixed with explicit `as never` mock args; tsc restored to exactly 21.
4. **DoctorDashboard dead links** (`/doctor/patients`, `/doctor/messages` — flagged at OPS-080): wired in OPS-081/082 — debt cleared.
5. **Environment restoration (external):** sandbox reset wiped node_modules/PG/Redis — reinstalled; DB rebuilt from migrations (37/37); baselines re-established (§3, §25).

## §25 — Known risks & pre-existing failures (identical + documented)

- **Pre-existing e2e failures (this restored environment):** `account-lifecycle` (2F), `content-platform` (seed inserts `role:'PHARMACIST'` uppercase → violates `CHK_users_role_allowed` → cascading F), `content-throttle` (3F), `support-ticket-journey` (suite init failure). **Proof of identity:** a worktree at Phase-7 head `1f98d97` run in the same restored environment yields the SAME 4 failing suites (62F/10P/72T). Root causes are stale specs vs tightened CHECKs / parallel-init contention — none touch doctor flows.
- **`migration-baseline` standalone suite:** stale `EXPECTED_MIGRATIONS = 15` (vs 32 at Phase-7 head / 37 now) + by-design empty-DB rebuild makes it unsafe inside the parallel run; needs its own registry update step (recommend a follow-up phase task; NOT changed here to keep the phase scoped).
- **`npm run lint` (backend) is --fix-bearing:** must never be used as a gate (standing rule honored; the accidental sweep was fully reverted via `git checkout --`).
- Unit-suite fail-set (75F) is unchanged and remains the documented pre-existing baseline.

## §26 — Commits, heads & push state

| Repo | Local head | Pushed |
|---|---|---|
| `salamat_backend` | `d98e1e9` + this phase's closing commit(s) (e2e FK/namespace fix + tsc restoration; `docs/ops/OPS-083-DEFERRED.md`; this report) | through `d98e1e9` (2026-09-14) — closing commits LOCAL, awaiting a fresh per-request token |
| `salamat_panel` | `8031558` (OPS-082) — no OPS-083 delta (DEFERRED = no UI) | ✅ `1227344 → 8031558` |
| `salamat_patientApp` | `08ee0e3` — untouched | ✅ |

Phase-8 commit chain (backend): `a885b20` (OPS-080 e2e lint pass) → `4df84b2` (`feat(doctor): implement OPS-081 relationship-scoped patients`) → `d98e1e9` (`feat(doctor): implement OPS-082 doctor patient messaging`) → closing commits (see git log). Panel: `63daa49` (OPS-080) → `b60f6e4` (OPS-081) → `8031558` (OPS-082). Trees clean at report time.

## §27 — Phase boundary — STOP

Per the standing phase rule: **Phase 8 ends here. NO Phase 9 work is authorized or started** (Content/Audience/Journey/Campaign admin stays untouched). Next actionable items outside this phase: (a) owner Q&A to sign or explicitly reject doctor plan-write (lifts/keeps the OPS-083 DEFER), (b) migration-baseline registry refresh step, (c) the four pre-existing e2e suite repairs — each a separate, scoped task.

---

**FINAL VERDICT: `PHASE 8 COMPLETE WITH DEFERRED ITEMS`**
