# Care Circle — Offline / Replay Security

## ۱. مسیرهای Offline شناخته‌شده

| مسیر | نویسنده | revalidate هنگام write/replay | idempotency | وضعیت |
|---|---|---|---|---|
| Medication intake | `medicationIntake.service.ts` | ✅ lock رابطه + consent + permission + ownership + actor | کلید اختیاری، actor/operation scoped، fingerprint، replay مجاز با بازبینی | **PASS** (تست HTTP/DB) |
| Measurement record | `MeasurementRecord.service.ts` | ✅ | کلید اختیاری | **PASS** |
| Activity log | `activityLog.service.ts` | ✅ | کلید | **PASS** (aggregation پس از commit، تکرارپذیر) |
| Symptom/Mood log | `symptomLog.service.ts` | ✅ (mood جدا) | کلید | **PASS** |
| CareTask create/update/assign/complete/cancel/confirm | `care-task.service.ts` | ✅ | کلید + snapshot رمزنگاری‌شده | **PASS** |
| Measurement plan create | `measurementPlan.service.ts` | ✅ | کلید | **PASS** (atomicity ۲/۲) |
| Inventory stock event | `medicationInventory.service.ts` | ✅ | کلید | **PASS** (ledger/reminder/audit اتمیک) |
| سایر plan mutationها، inventory upsert/settings، refill transitions | گوناگون | ❌/جزئی | اغلب بدون کلید | **OPEN** |
| `ConnectionSyncValidationService` | بدون caller اجرایی | — | — | **OPEN** (وجود کلاس اثبات enforce نیست) |

## ۲. قرارداد idempotency

- کلیدها **اختیاری** هستند مگر در مسیرهایی که صریحاً اجباری شده‌اند؛ بدون کلید هیچ تضمین retry وجود ندارد (در OpenAPI هم همین‌طور مستند است).
- scope: `(actor_user_id, operation, resource)` + fingerprint بدنه؛ payload متفاوت با همان کلید ⇒ `409`.
- نتیجه (پاسخ کامل) اتمیک با mutation و audit ذخیره می‌شود؛ rollback در خطای audit کلید را هم برمی‌گرداند (تست‌شده).
- retention/rotation: تعیین نشده → **OPEN** (نیازمند سیاست نگهداری).

## ۳. Revocation در replay

- revoke رابطه، expiry، withdrawal رضایت و حذف مجوز همه در مسیرهای جدول ۱ هنگام replay دوباره خوانده می‌شوند؛ تست `offline replay after revoke` برای intake و suiteهای مشابه سبز است.
- خطای مجوز در replay `retryable: false` برمی‌گرداند تا کلاینت آن را در صف نگه ندارد.

## ۴. Crash / Restart / Partial

| سناریو | پوشش |
|---|---|
| Crash قبل از commit | با idempotency تراکنشی مسیرهای PASS پوشش می‌دهد (کلید آزاد، retry مجاز) |
| Crash بعد از commit | replay همان پاسخ snapshot را برمی‌گرداند (تست‌شده برای CareTask) |
| Partial batch replay | **OPEN** — batch endpoint رسمی وجود ندارد؛ هر operation جداگانه است |
| Retry پس از restart سرور | با DB واقعی تست نشده (restart فرایند در harness) |
| Duplicate delivery صف | برای inventory event و CareTask تست شده (بدون side effect دوم) |

## ۵. طبقه‌بندی خطا

`Authorization denial / expired / revoked / consent withdrawn / permission missing / ownership mismatch` → غیرقابل retry؛ `validation` → 400؛ `transient/server` → retry توسط کلاینت با همان کلید.

## ۶. ریسک‌های باز

1. کلید idempotency در بیشتر endpointها اجباری نیست؛ کلاینت می‌تواند بدون کلید تکرار کند.
2. retention کلیدها و snapshot (که دادهٔ پزشکی رمزنگاری‌شده دارد) مصوب نشده.
3. `ConnectionSyncValidationService` هیچ caller ندارد؛ مسیر sync عمومی وجود ندارد.
4. replay پس از تغییر catalog می‌تواند به‌دلیل validation اولیه رد شود (fail-closed، اما نیازمند تصمیم دربارهٔ پیام به کاربر).
