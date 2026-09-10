# OPS-002 — IMPLEMENTATION REPORT (Phase 0 · Repair the four red foundation specs)

> Step: `OPS-002 — Repair the four red foundation specs we intend to reuse`
> Source of truth: `YARA_ROADMAP_OF_BUILDING_PANEL.md` · Repo: `salamat_backend`
> Status: **OPS-002 COMPLETE** · Follows OPS-001 (`8ae61af`)

## 1. Executive Summary

The four red foundation suites that Phase 4's ticket lifecycle will build on (prescription state machine, idempotency middleware, notification claim, notification provider contract) are green again — **exclusively by aligning stale test mocks with the current service signatures**, exactly as the roadmap mandates ("هم‌راستاسازی mock repositories با signature فعلی سرویس‌ها؛ نه تغییر رفتار سرویس"). **Zero service/source changes; zero assertions weakened, deleted, or skipped; one assertion ADDED.** Repo-wide failures moved exactly by the repaired amount: 90 → 80 failed tests, 18 → 14 failed suites (the roadmap's own target «۱۸ → ≤۱۴»), and `tsc --noEmit` improved 24 → 21 as a side effect of fixing the constructor-arity drift in one file.

## 2. Baseline (start of this turn, exact)

- Commit `8ae61af`, `git status --porcelain` = 0.
- The four suites: **4 failed · 10 failed / 12 passed of 22 tests**.
- Repo-wide: **106 suites: 88 pass / 18 fail · 714 tests: 624 pass / 90 fail**.
- `tsc --noEmit`: **24 errors** (pre-existing baseline).

## 3. Root Cause per Repaired Spec (with evidence)

1. **`notificationProviderInterface.foundation.spec.ts`** (1 fail + 2 latent tsc errors): `PushProviderService` gained a **required `deviceRepo` constructor argument** in Phase 5 (`deviceRepo.find({where:{user_id,is_active:true}})`; no devices → `FAILED`). The spec still constructed `new PushProviderService()` — runtime `undefined.find` crash, and 3× `TS2554` at type level. Fix: provide an active-device mock repo (dispatch test) / inert repo (metadata tests). Semantics identical; **one new assertion added** (`deviceRepo.find` called with the canonical filter).
2. **`notificationClaim.foundation.spec.ts`** (6 fails): the mock query-builder was flat — `update: () => ({ set, where, andWhere, execute })` with `set` a bare `jest.fn()` returning `undefined`; the service chains `update().set().where().andWhere().execute()`, so `set()` returned `undefined` and `.where` exploded (`Cannot read properties of undefined (reading 'where')`). Fix: every builder method `mockReturnThis()` on one chain object. The `affected`-driven true/false semantics are unchanged.
3. **`security.middleware.foundation.spec.ts`** (2 fails): (a) a **module-level shared `next` spy leaked** test 1's call into test 2's `expect(next).not.toHaveBeenCalled()` → fresh spy per test; (b) `makeDataSource` built a **new repo on every `getRepository()` call**, but the middleware now resolves the repository **once** and reuses it for the cache write, so the test's save-assertion inspected a different mock instance than the one written to (0 calls) → one stable repo per DataSource. Both assertions' semantics untouched.
4. **`prescriptionManagement.foundation.spec.ts`** (1 fail): the transaction mock handed back a detached two-arg repo (`create: (e,v)=>v`, `save: async (e,v)=>v`) per call, while the service uses the standard **one-arg repository style** inside the transaction (`manager.getRepository(Prescription).create(value)/.save(value)`) — so `save()` returned `undefined` and `savedPrescription.prescription_id` crashed. Fix: route `manager.getRepository(Entity)` to the SAME outer mocks (`Prescription→prescriptionRepo`, `PrescriptionItem→itemRepo`, `Medication→medicationRepo`) and give `itemRepo` the `create` the service now calls. All five PRE-002/003/005 field assertions now observe the real captured payload.

## 4. Files Changed (exactly four, all test files)

| File | Change |
|---|---|
| `src/modules/notification/services/notificationProviderInterface.foundation.spec.ts` | device-repo mock for `PushProviderService` (3 constructions) + factory + 1 added assertion |
| `src/modules/notification/services/notificationClaim.foundation.spec.ts` | query-builder chain mock → `mockReturnThis` |
| `src/modules/security/security.middleware.foundation.spec.ts` | per-test `next` spy + stable repository identity |
| `src/modules/prescription/services/prescriptionManagement.foundation.spec.ts` | transaction manager routes to the same mocks; one-arg repo style; `itemRepo.create` |

## 5. No-Weakening Proof (mechanical, per file)

| Spec | `expect(` count | `it` blocks | skips |
|---|---|---|---|
| prescriptionManagement | **12 → 12** | 7 → 7 | 0 |
| security.middleware | **7 → 7** | 4 → 4 | 0 |
| notificationClaim | **7 → 7** | 6 → 6 | 0 |
| notificationProviderInterface | **12 → 13 (one ADDED)** | 5 → 5 | 0 |

`git diff` contains only mock wiring + comments; no `expect` removed, no assertion body changed, no `skip`/`only`/timeout-extension introduced. Diff stat: 4 files changed, 57 insertions(+), 19 deletions(-).

## 6. Gates (exact commands / exact results)

| Gate | Command | Baseline | Final | Verdict |
|---|---|---|---|---|
| The 4 suites | `npx jest <4 spec paths>` | 4 fail (10/22) | **22/22 PASS, 4/4 suites** | PASS |
| Repo-wide regression | `npx jest --silent` | 18 fail suites / 90 fail tests | **14 fail suites / 80 fail tests (634 pass of 714)** | PASS (roadmap target «≤14» met; the delta = exactly the repaired 10 tests) |
| Typecheck | `npx tsc --noEmit` | 24 errors | **21 errors** (0 in the four files; the constructor-arity repairs eliminated 3 pre-existing errors) | PASS (≤24) |
| Assertion audit | `git show HEAD:` diff counts | — | table §5 | PASS |

Remaining 14 red suites are the pre-existing mock-drift population explicitly OUT of OPS-002 scope (activities 1, entities/medication 1, medication services 9, reminder-core 1, symptom 2 — the same classes audited in Phase-1 baseline). They are not silently ignored: they remain documented repo baseline and candidates for a future dedicated cleanup step.

## 7. Security / Data Considerations

No production code touched; no fixtures with fabricated health data added (mocks return inert ids); no behavior change to the state machine, idempotency middleware, or notification claim/provider services — their contracts are now guarded by green specs again.

## 8. Git

- Started at `8ae61af` (clean). After: exactly the 4 spec files modified + this report + roadmap ledger updates (in `/home/user/YARA_OPERATIONS_PANEL_V1.md` and `/home/user/YARA_ROADMAP_OF_BUILDING_PANEL.md`, both kept in sync).
- Commit: `feat(test): OPS-002 — repair the four red foundation specs by aligning stale mocks with current service signatures (22/22 green; repo-wide 90→80 fail, tsc 24→21; zero assertions weakened — counts 12→12, 7→7, 7→7, 12→13)`

## 9. Why OPS-003 Was NOT Started

This turn's mandate authorizes exactly one step. OPS-002 is complete with every gate at an exact result; the OpenAPI gate (OPS-003) awaits explicit approval.
