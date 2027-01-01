# TASK-BE-001 Step 1 — Shape table for the 10 FEAT-001 endpoints (API-001 §4)

> Step 1 report (TASK-BE-001 §3 Step 1.2), corrected to the API-001 §4
> scope after the owner decisions in API-001 §8 (Q1–Q6): Today =
> `GET /reminders/today`; `GET /routines/today` and the care-report
> endpoints are **not** in FEAT-001 scope. Step 2 (below, same PR) adds
> the response schemas for exactly these 10 endpoints — no runtime
> behaviour change, baseline not refreshed.

Sources (backend @ `b37590f` + this PR's decorators):
`reminder.controller.ts` (R-CTRL), `reminderOccurrence.service.ts` (R-OCC),
`reminderCore.service.ts` (R-CORE), `reminder-response.dto.ts` (R-DTO, new),
entities `reminder.entity.ts` / `reminder-occurrence.entity.ts` (ENT),
`progress.controller.ts` (P-CTRL), `progress-access.service.ts` (P-ACC),
`progress-person-response.dto.ts` (P-DTO, new). Mobile types checked in
`YARA_APP` `src/lib/api/endpoints/reminder.ts` (M-REM) and `progress.ts`
(M-PROG).

## 1. Endpoints

| # | Endpoint | Returns | Source |
|---|---|---|---|
| 1 | `GET /reminders/today?patient_id?&date?` | `ReminderOccurrenceResponseDto[]` (effective-time asc; generates the day first) | R-CTRL:124 → R-OCC:500, hydration R-OCC:332 |
| 2 | `GET /reminders/history?patient_id?&from?&to?` | same array (range; generates range first; not past-only) | R-CTRL:145 → R-OCC:533 |
| 3 | `GET /reminders/streak?patient_id?` | `ReminderStreakDto` | R-CTRL:86 → R-OCC:223 |
| 4 | `GET /reminders/performance?patient_id?&from?&to?` | `ReminderPerformanceDayDto[]` (date asc) | R-CTRL:64 → R-OCC:146 |
| 5 | `POST /reminders/occurrences/{id}/complete` `{reason?}` | `ReminderOccurrenceResponseDto` (201) | R-CTRL:205 → R-OCC:564 |
| 6 | `POST /reminders/occurrences/{id}/skip` `{reason?}` | `ReminderOccurrenceResponseDto` (201) | R-CTRL:221 → R-OCC:564 |
| 7 | `POST /reminders/occurrences/{id}/undo` | `ReminderOccurrenceResponseDto` (201, status back to `due`) | R-CTRL:239 → R-OCC:816 |
| 8 | `PATCH /reminders/occurrences/{id}` `{override_time?,override_dose?,note?}` | `ReminderOccurrenceResponseDto` (200; due-only, else 409) | R-CTRL:97 → R-OCC:80 |
| 9 | `POST /reminders` (`CreateReminderDto`) | `ReminderResponseDto` (201) | R-CTRL:109 → R-CORE:208 |
| 10 | `GET /progress/persons` | `ProgressPersonDto[]` | P-CTRL:82 → P-ACC:179 |

Auth for all reminder endpoints: Bearer, `@Roles(patient,caregiver)`,
subject resolved via `PatientAccessService` with `MANAGE_REMINDERS`
(self or linked caregiver with consent). Progress persons: Bearer,
`@Roles(patient,caregiver,doctor)`, actor-scoped list (self-patient
first, then caregiver-managed subjects).

## 2. `ReminderOccurrenceResponseDto` (endpoints 1,2,5,6,7,8)

| Field | Type | Nullable | Source |
|---|---|---|---|
| occurrence_id | uuid | no | ENT occurrence:35 |
| reminder_id, patient_id | uuid | no | ENT occurrence:38,41 |
| due_at | date-time | no | ENT occurrence:44 |
| status | enum `due\|completed\|skipped\|missed\|cancelled` (lowercase) | no | ENT occurrence:52; enum `reminder-occurrence-status.enum.ts` |
| actioned_at | date-time | yes | ENT occurrence:57 |
| actioned_by_user_id | uuid | yes | ENT occurrence:61 |
| action_reason | string | yes | ENT occurrence:65 |
| override_time | date-time | yes | ENT occurrence:69 — effective time = `override_time ?? due_at` |
| override_dose | string | yes | ENT occurrence:73 |
| note | string | yes | ENT occurrence:77 |
| claim_token, claimed_at, dispatched_at, delivery_failed_at | uuid/date-time | yes | ENT occurrence:81-92 — **NON-CONTRACTUAL** (API-001 §8 Q3), marked deprecated in schema |
| created_at, updated_at | date-time | no | ENT occurrence:95,98 |
| reminder | `ReminderResponseDto` | no | joined relation (R-OCC getToday/history leftJoin; findOne relations elsewhere) |

## 3. `ReminderResponseDto` (nested `reminder`; direct for endpoint 9)

| Field | Type | Nullable | Source |
|---|---|---|---|
| reminder_id | uuid | no | ENT reminder:35 |
| patient_id | uuid | yes (legacy rows only) | ENT reminder:39 |
| created_by_user_id, user_id (deprecated) | uuid | yes | ENT reminder:43,47 |
| entity_type | enum (medication, medication_plan, medication_refill, missed_dose, measurement, measurement_plan, activity, activity_plan, mood, symptom, routine_item) | no | ENT reminder:50 |
| entity_id | uuid | no | ENT reminder:53 |
| schedule_config | object (additionalProperties) | no | ENT reminder:56 |
| metadata | object (additionalProperties) | yes | ENT reminder:59 |
| next_trigger_at, last_triggered_at | date-time | yes | ENT reminder:62,75 |
| is_active (deprecated mirror), status (`active\|paused\|cancelled`) | boolean / enum | no | ENT reminder:66,69 |
| timezone | string | no | ENT reminder:72 |
| execution_count | number | no | ENT reminder:78 |
| created_at, updated_at | date-time | no | ENT reminder:81,84 |
| patient_medication?, entity? | presentation objects | absent unless hydrated | R-OCC:332 hydration (today/history medication rows only; best-effort) |

## 4. Performance / streak / persons (endpoints 3,4,10)

| Endpoint field | Type | Nullable | Source |
|---|---|---|---|
| performance[].date | date (patient-local YYYY-MM-DD) | no | R-OCC:146+ |
| performance[].total/completed/skipped/missed/pending | number | no | R-OCC reduce; `pending` = every other status |
| performance[].completionRate | number (0–100) | no | R-OCC map (`completed/total*100`, 0 if total 0) |
| streak.currentStreak / longestStreak | number (camelCase) | no | R-OCC:223+ (successful day: total>0, completed>0, missed=0, skipped=0; current ends yesterday) |
| persons[].patient_id / display_name / timezone | uuid / string / string | no | P-ACC:50-60 |
| persons[].relation | `self\|caregiver-managed` | no | P-ACC:53 |
| persons[].is_self | boolean | no | P-ACC:54 |
| persons[].avatar_color / avatar_icon / profile_picture_url | string | yes | P-ACC:56-58 |
| persons[].permitted_tabs | enum[] `medications\|measurements\|activities\|symptoms` | no | P-ACC:59; `progress-tab.enum.ts` |

## 5. Mobile-client comparison (Step 1.3) — mismatches to fix in the mobile task

| Mobile assumption | Backend truth | Verdict |
|---|---|---|
| `ReminderOccurrence.status`: uppercase `"DUE"\|"PENDING"\|"PROCESSING"\|"COMPLETED"\|…` (M-REM:10) | Lowercase `due\|completed\|skipped\|missed\|cancelled` only | 🔴 **Mismatch — backend does not return uppercase/`PENDING`/`PROCESSING` status values.** Contract now documents lowercase; mobile must map/compare lowercase. No backend change (would be breaking). |
| `ReminderOccurrence.reminder?: any` (M-REM:18) | Nested `ReminderResponseDto` (+ hydrated presentation on today/history) | ✅ Confirmed/documented now; fields above are the contract. |
| Occurrence fields occurrence_id…action_reason (M-REM:6-17) | All returned; backend also returns `actioned_by_user_id`, `created_at`, `updated_at` (extra, harmless) | ✅ Confirmed |
| `ReminderPerformance` fields incl. `completionRate` (M-REM:20-28) | Identical names/types | ✅ Confirmed |
| `ReminderStreak {currentStreak,longestStreak}` (M-REM:30-33) | Identical | ✅ Confirmed |
| `ProgressPerson` (M-PROG:256-266) | Identical to `PersonSummary` | ✅ Confirmed |
| `createReminder(payload: any)` untyped (M-REM) | `CreateReminderDto` request schema already in spec; response now `ReminderResponseDto` | ✅ Confirmed (request unchanged) |

## 6. Step 2 result (this PR)

Swagger decorators (`@ApiOkResponse`/`@ApiCreatedResponse` + new response
DTO classes) on the 10 controllers methods; equivalent schemas added to
`openapi/openapi-v1.yaml` (V1.8.0, additive). `openapi:lint` 0 errors /
133 pre-existing warnings; `openapi:validate-paths` 920/920, 0
undocumented. `npm run build` passes. Baseline **not** refreshed; the
two known breaking changes vs baseline are recorded in
`openapi/CHANGELOG.md` [V1.8.0] (Step 3), not reversed.

Note on `openapi:generate`: it was attempted in the sandbox and cannot
complete there — the script requires a migrated local `yara_care_test`
PostgreSQL + Redis and full app env, and by design refuses to overwrite
the curated tracked spec without `OPENAPI_WRITE_TRACKED=1`. The YAML
schemas in this PR are the exact equivalents of the new decorators
(class-name = schema-name); the next generate on a proper test DB must
reproduce them.
