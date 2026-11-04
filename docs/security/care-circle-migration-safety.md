# Care Circle — Migration Safety

## ۱. Migrationهای مرتبط (مخزن، بدون اجرا روی داده واقعی)

| Migration | موضوع | rollback |
|---|---|---|
| `1799200000000-AddRecordedByToMedicationIntakeLog` | actor/provenance intake | حذف ستون (با از دست رفتن attribution) |
| `1799200000001-AddExpiresAtToConnections` | expiry رابطه | حذف ستون |
| `1799200000002-CreateCareTasks` | جدول/ایندکس CareTask | drop |
| `1799300000000-AddConnectionRevision` | revision رابطه | حذف ستون |
| `1799300000001-AddIntakeProvenance` | source_type/event/sync | حذف ستون‌ها |
| `1799300000002-RelationshipConsentAndLegacyBridge` | consent + bridge محافظه‌کارانه | down فقط اگر consent جدیدی نباشد |
| `1799400000000-CanonicalMeasurementRls` | RLS v3 measurement | down فقط caregiver policies را حذف می‌کند و RLS را روشن نگه می‌دارد (fail-closed) |
| `1799500000000-HashRefreshTokens` | hash توکن + حذف plaintext | down ستون plaintext خالی برمی‌گرداند؛ نشست‌های قبلی باید دوباره login کنند |
| `1799100000000-ExpandMedicationAppearanceChoices` | ظاهر دارو (۵۶ icon/۲۸ رنگ) | down اگر مقدار جدید استفاده شده باشد خطا می‌دهد |

## ۲. شواهد اجرایی

| سنجه | نتیجه | لاگ |
|---|---|---|
| زنجیره کامل روی DB خالی | **۶۴ migration**، `migration:run` exit=0 (DB تازهٔ `yara_care_test_final`) | `migration-final.log` |
| اجرای مجدد بدون تغییر | idempotent (TypeORM) | همان |
| migration روی DB دارای دادهٔ legacy | ۳/۳ (`test/care-circle-legacy-migration.e2e-spec.ts`) | `care-circle-legacy-migration` |
| migration baseline + boot واقعی | ۵/۵ (`test/migration-baseline.e2e-spec.ts`) | اجرا در gate نهایی |
| backup/restore آزمایشی | fixture مصنوعی، `pg_dump`/`pg_restore --no-owner --no-acl`، hash یک connection/consent/۶ policy/۶۳ migration | سند `docs/audit/CARE-CIRCLE-CONSENT-MIGRATION-READINESS.md` |

## ۳. محدودیت‌ها (صریح)

1. هیچ migration روی داده واقعی اجرا نشده و زمان/downtime واقعی اندازه‌گیری نشده است.
2. backup/restore فقط داده مصنوعی و بدون owner/ACL؛ RPO/RTO واقعی اثبات نشده.
3. lock impact (ALTER TABLE ... SET NOT NULL / DROP COLUMN) روی جداول بزرگ اندازه‌گیری نشده؛ `DROP COLUMN` در Postgres metadata-only است اما NOT NULL scan نیازمند بررسی است.
4. duplicate/orphan رابطه: migration ترجیح می‌دهد rollback کند؛ عملیات reconciliation تصمیم انسانی می‌خواهد (DR-04).
5. rollout فقط در DBهای آزمایشی؛ برنامهٔ expand/bridge/rollback تولید و پنجرهٔ اجرا مصوب نیست.
6. **MIG-01 (ترتیب rollback):** `down` مهاجرت consent پیش از برگشت `1799400000000-CanonicalMeasurementRls` شکست می‌خورد، چون پالیسی‌های caregiver به `relationship_consents` وابسته‌اند. `migration:revert` به ترتیب معکوس این را حل می‌کند، اما rollback دستی باید اول RLS را برگرداند. این نکته در `legacy-final4.log` (پس از revert دو مهاجرت آخر: ۳/۳ سبز) و `legacy-final2.log` (بدون revert: شکست) مستند شده است.
