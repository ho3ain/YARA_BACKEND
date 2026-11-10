# Public professional presentations — doctors and pharmacists

This additive domain separates canonical professional identity from an explicitly
opted-in public CV. It does not create appointments, direct messaging, ratings,
endorsements, provider selection, or a medical specialty certification system.

## Routes

| Method | Path | Boundary |
|---|---|---|
| GET | `/professionals` | Anonymous, published + currently eligible only |
| GET | `/professionals/:id` | Same; independent public UUID, not user/doctor/pharmacist ID |
| GET | `/professionals/:id/media/:slot` | Same eligibility on every request; `avatar` or `banner` |
| GET | `/professionals/me` | Active JWT + doctor/pharmacist + live `professional.profile.manage` |
| PATCH | `/professionals/me` | Same; mandatory integer `revision`, optional explicit presentation fields |
| POST | `/professionals/me/media/:slot` | Same; multipart `file`, mandatory `If-Match: <revision>` |
| DELETE | `/professionals/me/media/:slot` | Same; mandatory `If-Match: <revision>` |

GET owner returns presentation fields plus `revision`, `published`, `can_publish`
and private `previews` (WebP data URIs for existing images, including drafts).
Before the first save, revision is zero and there is no persisted public UUID.
There is no owner-id input or arbitrary target-user editing endpoint.

Directory query: optional `role=doctor|pharmacist`, `q` (name/headline), exact
`specialty` (a self-declared activity-area label), exact `city`, `page` (1–10000),
`limit` (1–30, default 20). Response: `{items,total,page,limit}`. Ordering is stable
by public UUID. Search values are parameterized and `%`, `_`, `\` are escaped.
The joined page projects identity in bounded queries rather than per-row reads.

Public fields: `id`, `role`, `display_name`, `license_number`,
`identity_verified`, `headline`, `about`, `city`, `practice_address`,
`specialties`, `skills`, `languages`, `experience`, `education`, `awards`,
`avatar_url`, `banner_url`, `claims_source: self_declared`, and
`consultation: {direct_booking_enabled:false,provider_selection_enabled:false}`.
No auth user IDs, email, login phone, verification notes/reviewer, documents,
settlement data, canonical pharmacy ownership, or internal capacity is projected.

Text: headline 160, about 3000, city 100, public work address 500 characters.
Activity areas/languages: up to 12 strings; skills: 20; each string 1–80.
Experience/education/awards: up to 15 entries each, containing required string
keys `title` (1–160), `organization` (0–160), `period` (0–80),
`description` (0–1000). Empty sections are arrays, not null. Individual optional
fields may be omitted; null is not an alternative to empty string/array.
The owner JSON parser has a scoped 512 KiB ceiling for a maximum-sized CV.

## Publishing and identity

Default is unpublished. Doctor eligibility uses canonical `APPROVED` status.
Pharmacist eligibility uses `provider_profiles.verification_status=verified`
and a matching canonical pharmacist ID, never pharmacy verification. Both need
an active current professional account. Publication consent is role-bound.
Names/license always come from canonical identity, not the CV payload.
Changing canonical name/license invalidates the corresponding verification via
DB triggers, regardless of which update API issued the change. An unpublished,
unverified, suspended, removed, or role-changed presentation and its images return
404. Previously downloaded public material cannot be retracted.

Owner writes serialize on the auth user row, including the first creation.
Stale text edits or image mutations return 409. Transactions include the audit
write; audit payloads contain changed field names or media slot, not CV contents
or image bytes. This domain does **not** implement Idempotency-Key replay:
after a lost response, reload the owner revision before retrying.

## Media and operations

Real bytes only; no remote URL fetch. JPEG/PNG/WebP input, at most 3 MiB and
20 MP. Reject invalid formats, animation and MIME mismatches. Sharp rotates,
centre-crops, strips EXIF/GPS and reencodes to WebP: avatar 512×512, banner
1440×480, each at most 1 MiB. The two bounded blobs live in `bytea`, not an
unconfigured external storage provider. Deletion removes bytes. Input filenames
are neither persisted nor served. Successful uploads return 201 plus owner data.

Read responses use `private, no-store`; image responses add `nosniff` and a
restrictive CSP. Global throttling applies; uploads have a 10/minute limit.
Allow `If-Match` in CORS and at least 4 MiB multipart requests at the reverse
proxy. Provision enough DB/backup capacity and install Sharp platform binaries.
Grant the existing least-privilege runtime role the required CRUD privileges on
the two new tables; do not grant superuser privileges or direct anonymous DB access.
No RLS bypass or patient-data route was introduced; production must retain the
existing least-privilege runtime-role setup.

Deploy migration `1799900002008` before backend/panel/app rollout. No backfill,
synthetic professionals, automatic publication or automatic verification occurs.
The migration's down step deletes the new CV/media tables, not canonical
identities. Back up first; rollback does not restore invalidated verification.

## Reproducible checks

`qa/public-professionals-postgres.mjs` uses real routes/guards/JWT/TypeORM and
requires a fully migrated **local disposable** database named exactly
`yara_care_test_public_professionals`. Set `NODE_ENV=test`,
`DB_SYNCHRONIZE=false`, `DB_HOST=127.0.0.1`, and local DB_PORT/DB_USERNAME/
DB_PASSWORD/DB_NAME, then run `npm run test:public-professionals:postgres`.
It resets this domain, seeds synthetic test users and exercises down/up. Never
run it against staging/production. It does not print JWTs or real credentials.

Unit tests: `src/modules/public-professionals/professional.spec.ts`.
OpenAPI is generated from the actual AppModule with the existing guarded
`openapi:generate` workflow. Panel snapshot/endpoint registry must stay in sync.
The source-path validator now distinguishes Header/Headers from Head and assigns
methods to their own controller when one file declares multiple controllers;
its regression test is under `scripts/tests`.

## Validation record — 2026-11-09

- Full regression: 234 suites / 1856 tests passed; 5 suites / 16 tests skipped
  by existing gates, not counted as passing.
- New-domain focused unit tests: 20 passed; new module/migration ESLint clean.
- Production Nest build passed. Real PostgreSQL 17 harness: 16 scenario groups
  passed, including multipart WebP output, concurrent revisions, live authorization,
  eligibility revocation, canonical identity triggers and migration down/up.
- Actual AppModule OpenAPI: 473 source/spec paths match. OpenAPI lint has zero
  errors and 607 existing/recommendation warnings; snapshots match the panel.
- Local database-owner QA is not proof of production non-owner/RLS enforcement.
  Deploy and verify the existing runtime role's table grants in the target
  environment. No production migration or deployment was performed here.
