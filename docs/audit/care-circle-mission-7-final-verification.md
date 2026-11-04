# Mission 7 — Dependencies, quality and final verification (closure)

**Verdict: PASS on every mandatory engineering gate that can run in this
environment. 3 High dependency advisories remain OPEN with mitigation and an
approval path; nothing Critical.**

Environment: PostgreSQL 17.11 (`127.0.0.1:55439`, owner `yara_test`, runtime
`yara_runtime` NOSUPERUSER/NOBYPASSRLS), Redis 8 (`127.0.0.1:56379`), Node 20.20.2,
1.9 GB RAM sandbox (no swap) — which is why Jest is executed in shards.

## A. Dependency security

`npm audit` (this session): **critical 0 · high 3 · moderate 37 · low 3**.

| Package | Severity | Reachability | Mitigation now | Resolution path |
| --- | --- | --- | --- | --- |
| `multer` (via `@nestjs/platform-express`) | high | upload/`fileFilter` code paths only; the Care Circle API uploads no files on its routes | upload size/field limits already configured at the platform layer | major `@nestjs/platform-express` upgrade — needs a dedicated regression run, **not** done silently here |
| `nodemailer` | high | mail transport; in this environment the transport is the `logging` adapter and never speaks SMTP | no SMTP credentials are configured; provider is `BLOCKED_EXTERNAL_PROVIDER` (DR-07) | major upgrade + provider sandbox; requires approval (mission rule 7.A) |
| `@nestjs/platform-express` (advisory cluster) | high | same as multer | as above | as above |

No Critical vulnerability is open, and no High finding is silently ignored: each
has an owner-visible mitigation and a documented blocker.

## B. Lint and static analysis

| Check | Command | Result |
| --- | --- | --- |
| TypeScript | `npx tsc --noEmit -p tsconfig.json` | **0 errors** |
| Build | `npm run build` | exit **0** (`evidence/…/build-final.log`) |
| ESLint — files created/changed by this mission | `npx eslint src/modules/security/rls … test/*.e2e-spec.ts` | **0 errors** (only `no-unsafe-argument` warnings that also exist across the test suite) |
| ESLint — changed domain scope | `npx eslint src/modules/{security,measurement,progress,routine,userProfile,admin-users,notification,auth}` | **1,824 errors / 75 warnings — pre-existing** (baseline before this mission: 7,313 globally). Counted, not suppressed. |
| OpenAPI contract | `npm run openapi:check` | **305 paths, 0 undocumented, 0 deprecated, 0 method mismatch** |

The remaining lint debt is pre-existing style/typing debt in untouched lines
(`prettier/prettier`, `no-unsafe-*`), not security-relevant rules. No rule was
disabled and no `@ts-ignore`/`any`-widening was introduced to reach green.

## C. Integrated tests (all executed after the final code change)

| Layer | Command | Result |
| --- | --- | --- |
| Unit + integration | `npx jest --runInBand --shard=N/4` ×4 | **200 suites passed (5 skipped), 1,627 tests passed, 16 skipped, 0 failed** |
| RLS under the real runtime role | `RUN_RLS_RESTRICTED_E2E=1 DB_USERNAME=yara_runtime … test/rls-runtime-role` | **10/10** |
| Route authorization sweep (real router) | `test/care-circle-route-authorization` | **6/6** (374 operations) |
| Idempotency contract | `test/idempotency-contract` | **4/4** |
| Care Circle domain (revocation, replay, races, audit) | `test/care-circle-revocation-sync` | **43/43** |
| Notification delivery truth | `test/notification-delivery-truth` | **6/6** |
| Account lifecycle (device secrets, erasure) | `test/account-lifecycle` | **14/14** |
| Auth/session security | `test/auth-session-security` | **5/5** |

**Skipped tests and why** (nothing is skipped to look green):

* 16 unit-level `it.skip`/`todo` markers that predate this mission (unchanged).
* 5 e2e suites guarded by environment flags (`RUN_CARE_CIRCLE_E2E`,
  `RUN_RLS_RESTRICTED_E2E`, …) and `describe.skip` when the flag is absent — a
  deliberate guard so a suite can never run against a real database by accident.
  Every suite listed above was executed with the flag on.
* `test/care-circle-legacy-migration.e2e-spec.ts` requires the documented revert
  order (MIG-01) and is run after `migration:revert`; it is not part of the
  default shard run.

## D. Final freeze

`docs/audit/evidence/care-circle-missions-2026-11-04/freeze-manifest.txt`:

* HEAD `f3ded39`, 216 changed paths, uncommitted (no commit/push by design);
* 64 migrations on disk and applied, 0 pending;
* `package-lock.json` and `openapi/openapi-v1.yaml` SHA-256 recorded;
* complete changed-file list, evidence index, results summary and UTC timestamp.

## E. Acceptance gate

| Criterion | Result |
| --- | --- |
| All mandatory checks pass | PASS (build, tsc, tests, contract) |
| Remaining issues explicitly identified with risk + mitigation | PASS (3 High deps, lint debt, MIG-01, RLS-BG-01/ADMIN-01, DR-01…DR-12) |
| No test removed/weakened/skipped for a green result | PASS (one test was *strengthened*: the routine precedence spec now also asserts the 400 for a non-UUID id) |
| Freeze manifest reproducible | PASS |

---

## F. Update — remaining-items closure (2026-11-04, later the same day)

The three items this document left open were addressed; the full record is
`docs/audit/care-circle-remaining-items-closure.md` and the logs are in
`docs/audit/evidence/care-circle-remaining-closure-2026-11-04/`.

| Was | Now |
| --- | --- |
| RLS only on `measurement.records` / `record_components` | + `medication.patient_medications` (4 policies, FORCE RLS, startup verifier extended, 7 new tests under `yara_runtime`; restricted suite 17/17) |
| 98 operations without behavioural tests | **286 PASS / 88 OPEN** — the 10 Care Circle operations are covered by `test/care-circle-remaining-ops.e2e-spec.ts` (19/19); the remaining 88 are content platform (83) + catalog/reference/analytics |
| 3 High dependency advisories | **high 0 / critical 0** — nodemailer 10.3.1, multer 2.5.0 (pinned override) |
| Unit suite 1,627 passed | **1,629 passed / 16 skipped / 0 failed** (200 suites) |
| e2e run only for selected suites | full e2e on a clean migrated DB: **264 passed / 6 failed / 3 skipped**; the 6 failures are two pre-existing stale suites that also fail at `HEAD` (`pharmacy-dashboard` 5, `doctor-messaging` 1) |

New open items recorded rather than hidden: DoD 7.13 / 7.14 (the two stale
suites), RLS phase 2 (the remaining patient tables), DR-13 (staff read model
under RLS). Verdict is unchanged: **`NOT_READY`**.
