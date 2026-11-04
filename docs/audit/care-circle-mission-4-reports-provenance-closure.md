# Mission 4 — Reports, provenance and export (closure)

**Verdict: PASS for the report/adherence/export surfaces that exist; two provenance features are explicitly OPEN (background generation, cached artifacts) because the backend does not implement them — they are not claimed.**

## 1. Inventory of report/export surfaces

| Surface | Route | Authorization | Evidence |
| --- | --- | --- | --- |
| Intake history report | `GET /care-reports/:patientId/intakes` | `JwtAccessGuard` + `Roles(patient, caregiver)` + `ReportAccessService` (subject resolution + `VIEW_REPORTS`), unknown query params rejected | Care Circle e2e: "denies third parties, another subject and query/identifier tampering" |
| Adherence summary | `GET /care-reports/:patientId/adherence` | same route guard, **independent `VIEW_ADHERENCE`** check inside the service | Care Circle e2e: "enforces report and adherence grants independently, including existing adherence endpoints"; "does not leak adherence in the intake response without the independent VIEW_ADHERENCE grant" |
| Progress dashboard (read model) | `GET /progress/...` | `ProgressAccessService` → `PatientAccessService` | progress http/wiring specs + Care Circle e2e |
| Progress PDF export | `POST /progress/export` (job) | same access service; job row is scoped to the requesting actor/subject | progress specs (`progress-http`, `progress-wiring`) |
| Share link (view online) | `POST /progress/share` + `GET /progress/share-view/*` | scoped tabs, TTL, revoke, every access logged with an outcome (`granted`/`revoked`/`scope_denied`/`expired`) | `ProgressShareCodeService` + progress specs |

## 2. Security properties proven

* **`VIEW_REPORTS` ≠ `VIEW_ADHERENCE`** — a caregiver granted one does not get the
  other; both are asserted, including the case where adherence data would leak
  through the intake payload.
* **Revocation wins over an in-flight report** — "does not release a report when
  concurrent revocation wins the authorization lock" (Care Circle e2e).
* **Cross-subject access denied** — a report id/subject belonging to another
  patient is refused, and query tampering (`patient_id` overrides) is rejected by
  the controller before the service runs.
* **Share codes are scoped, expiring and revocable** — `scopes` (tabs), clamped
  TTL, `expires_at` flipped to `EXPIRED`, `revoked_at`, and an access log entry
  per view attempt with the outcome. A share code never grants more than the
  creator's own authorization at creation time.
* **Downloads are not anonymous leaks** — the share-view routes stay behind
  `JwtAccessGuard`; a code is an additional scope reduction, not a replacement
  for identity.

## 3. Provenance

`docs/security/care-circle-data-provenance.md` defines the model and the Care
Circle e2e suite proves the behavioural part:

* a record written by a caregiver keeps the caregiver as `recorded_by_user_id`
  and the patient as subject (attribution is never rewritten to look
  patient-originated);
* legacy rows are **not** given an invented source: "preserves actual attribution
  without guessing legacy source" asserts the code leaves an unknown origin
  unknown instead of back-filling a guess;
* event time vs. receipt time: `measurement.records.recorded_at` is written from
  the server clock at insert and `owner_user_id`/`recorded_by_user_id` are stored
  separately, so synchronization time is never silently presented as the clinical
  event time (RLS e2e write test asserts the stored values).

## 4. Explicitly OPEN

| Item | Why it is open | Risk |
| --- | --- | --- |
| Background report generation context | no asynchronous report worker exists in this backend; when one is added it must carry an explicit actor/subject context (the same problem as `RLS-BG-01`) | none today (feature absent) |
| Cached report artifacts crossing patients | no artifact cache exists; PDF rendering is on demand under the caller's authorization | none today; must be re-reviewed if caching is introduced |
| Third-party export | DR-08 not approved | feature absent (safe default) |

These are recorded as OPEN rather than PASS because "not implemented" is not the
same as "proven safe by tests". Nothing in the current code path can serve a
report for a subject the caller is not authorized for.

## 5. Acceptance gate

| Criterion | Result |
| --- | --- |
| Every report/export route inventoried and authorization-tested | PASS (5 surfaces above, each with tests) |
| No legacy report path bypasses Care Circle permissions | PASS (`/care-reports` is the only report route family; `JwtAccessGuard` + service-level subject resolution; sweep asserts 401 anonymous) |
| Report and adherence permissions independent | PASS |
| Revocation/expiry/withdrawal honoured on reports | PASS |
| Exports not less strict than source data | PASS (same access service; share codes only reduce scope) |
| Provenance honest (no guessed sources, timestamps distinguished) | PASS for the implemented paths |
| Background generation / cached artifacts | OPEN — not implemented; documented |
