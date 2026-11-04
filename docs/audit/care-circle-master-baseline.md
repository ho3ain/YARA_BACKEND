# Yara Care Circle — Master Baseline (2026-11-04)

> Mission 0 deliverable of «MASTER BACKEND COMPLETION MISSION». Everything below
> was executed in this environment on 2026-11-04 (Asia/Tehran); nothing is copied
> from an earlier report unless it is re-verified and the evidence path is given.

## 1. Repository state

| Item | Value |
| --- | --- |
| Repository | `/home/user/YARA_BACKEND` (only repository touched) |
| Branch / HEAD | `main` · `f3ded39` |
| Working tree | 202 changed paths (162 files changed, 8,539 insertions, 4,131 deletions) — **uncommitted**, as required (no commit/push) |
| APP / PANEL / WEBSITE | untouched (`git status` clean in those roots) |
| `node_modules` | reinstalled this session with `npm ci` (848 packages, exit 0) |

## 2. Database and infrastructure used for evidence

| Component | Value |
| --- | --- |
| PostgreSQL | 17.11 (Debian) at `127.0.0.1:55439`, data dir `/tmp/yara-master-pg`, `auth=trust`, `fsync=off` (ephemeral test cluster) |
| Databases | `yara_care_test` (owner `yara_test`), `yara_care_test_restricted` (owner `yara_test`, used with `yara_runtime`), `yara_care_test_account` |
| Roles | `yara_test` (SUPERUSER, migration/seed only) · `yara_runtime` (`NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE`, owns nothing) |
| Redis | 8.x at `127.0.0.1:56379` (BullMQ/queue paths) |
| Migrations applied | 64 (`typeorm_migrations`), **0 pending** in `yara_care_test` and in `yara_care_test_restricted` |
| Migration files on disk | 68 `.ts` under `src/migrations/` (64 migrations + 4 `*.spec.ts` helpers) |

The restricted database was prepared exactly as a deployment must be: schema
created by the owner role, then

```
GRANT USAGE ON SCHEMA <s> TO yara_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA <s> TO yara_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA <s> TO yara_runtime;
```

for every non-system schema (123 tables). `yara_runtime` never owns a table, so
PostgreSQL enforces policies on it (it is not `BYPASSRLS`, not superuser).

## 3. Build / static status

| Check | Command | Result |
| --- | --- | --- |
| TypeScript | `npx tsc --noEmit -p tsconfig.json` | **0 errors** |
| Build | `npm run build` | see `docs/audit/evidence/care-circle-missions-2026-11-04/` (run at final gate) |
| OpenAPI contract | `npm run openapi:check` | run at final gate (Mission 7) |
| Lint (security scope) | `npx eslint src/modules/{security,auth,account-data}` | run in Mission 7; previously 105 pre-existing errors after this mission's fixes |

## 4. Test baseline (executed this session)

| Suite | Command | Result |
| --- | --- | --- |
| RLS under the real runtime role | `RUN_RLS_RESTRICTED_E2E=1 DB_USERNAME=yara_runtime … jest test/rls-runtime-role.e2e-spec.ts` | **10/10 pass** (`mission-1-rls-runtime-role.log`) |
| Care Circle HTTP/JWT/PostgreSQL | `RUN_CARE_CIRCLE_E2E=1 … jest test/care-circle-revocation-sync.e2e-spec.ts` | **43/43 pass** (`mission-1-care-circle-regression.log`) |
| Unit — measurement/progress/security/admin | `npx jest src/modules/{measurement,progress,security,admin-users}` | **187/187 pass in 26 suites** |
| Full unit suite / Jest aggregate | `npx jest` | run at final gate (Mission 7) |

Skipped tests: the e2e suites are guarded by environment flags
(`RUN_CARE_CIRCLE_E2E`, `RUN_RLS_RESTRICTED_E2E`, …) and `describe.skip` when the
flag is absent, which is a deliberate guard against accidental runs on a real
database. Every suite quoted above was **executed**, not skipped. Remaining
`skip`/`todo` counts are enumerated in Mission 7.

## 5. Dependency vulnerabilities (this session, `npm audit`)

`critical 0 · high 3 · moderate 37 · low 3 · total 43`

| Package | Severity | Path | Status |
| --- | --- | --- | --- |
| `@nestjs/platform-express` → `multer` | high | runtime upload stack | OPEN — requires a major `@nestjs/platform-express` upgrade; documented in Mission 7 |
| `multer` (direct advisories: DoS via pending `fileFilter`, by tel 2025-11) | high | same | OPEN — mitigated by upload limits; upgrade path documented |
| `nodemailer` | high | mail transport | OPEN — major upgrade, explicitly out of scope without approval (mission rule 7.A) |

No Critical vulnerability is open. No High/Critical finding is silently ignored:
each is carried into Mission 7 with reachability, mitigation and the approval it
needs.

## 6. Open decisions (unchanged, see `docs/security/care-circle-open-decisions.md`)

| ID | Question | Status |
| --- | --- | --- |
| DR-01 | Guardian / legal representative / patient without an account | `BLOCKED_EXTERNAL_DECISION` |
| DR-02 | Consent text and policy version approval | `BLOCKED_EXTERNAL_DECISION` |
| DR-03 | Audit/snapshot retention and deletion | `BLOCKED_EXTERNAL_DECISION` (conservative technical default in force) |
| DR-04 | Duplicate/orphan relationship reconciliation | `BLOCKED_EXTERNAL_DECISION` (no automatic merge) |
| DR-05 | Non-caregiver roles in CareTask | `BLOCKED_EXTERNAL_DECISION` (unsupported roles stay disabled) |
| DR-06 | Medication transfer with full history | `BLOCKED_EXTERNAL_DECISION` (feature disabled) |
| DR-07 | Push/SMS provider and delivery guarantee | `BLOCKED_EXTERNAL_PROVIDER` (internal engine provider-independent) |
| DR-08 | Third-party export | `BLOCKED_EXTERNAL_DECISION` |
| DR-09 | Mood-only path | `BLOCKED_EXTERNAL_DECISION` |

## 7. Production-risk blockers carried into the missions

| ID | Risk | Severity |
| --- | --- | --- |
| RLS-CTX-01 | RLS actor was set in autocommit, so protected reads returned 0 rows for the legitimate owner under a non-owner role | **closed in Mission 1** |
| RLS-BG-01 | Background workers have no modelled RLS subject; measurement reads fail closed until a reviewed system context exists | OPEN (fail-closed, no data leak) |
| RLS-ADMIN-01 | No admin policy on RLS-protected measurement tables; admin health view is explicitly marked `DENIED_BY_RLS` | OPEN (decision) |
| MIG-01 | Consent migration `down` fails while RLS policies exist; rollback order is RLS → hash → consent | OPEN (documented order) |
| COV-01 | Only a subset of the 306 in-scope operations have executable positive/negative authorization evidence | tracked in Mission 2 |
| DEP-01..03 | 3 High dependency advisories | OPEN with mitigation |

## 8. Evidence index

| Path | Content |
| --- | --- |
| `docs/audit/evidence/care-circle-missions-2026-11-04/mission-1-rls-runtime-role.log` | RLS proof under the real runtime role (10 tests) |
| `docs/audit/evidence/care-circle-missions-2026-11-04/mission-1-care-circle-regression.log` | Care Circle regression after the RLS change (43 tests) |
| `docs/audit/evidence/master-security-2026-11-04/` | previous mission's gate logs (baseline reference) |
