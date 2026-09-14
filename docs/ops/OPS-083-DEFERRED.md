# OPS-083 — DEFERRED (Phase 8 · Doctor treatment/plan actions)

> Step: `OPS-083 — Doctor treatment/plan actions (guarded, audited)`
> Status: **DEFERRED — گیت ایمنی محصول برقرار نشد؛ هیچ endpoint/UI/فیلد/permissionی اضافه نشد** · 2026-09-14
> Verdict source: roadmap `YARA_ROADMAP_OF_BUILDING_PANEL.md` L816–825 · spec `YARA_OPERATIONS_PANEL_V1.md` L1568–1578

## 1. الزام رودمپ (عین متن)

> **Backend Work:** اگر V1: `POST/PATCH /doctor/patients/:id/plans` → **از همان `MedicationPlan` service** با actor=doctor + policy + history + audit (no direct DB mutation)؛ `ReminderCoreService.createForActor/cancelForActor` برای زمان‌بندی…
> **Risks:** دامنهٔ بالینی سنگین؛ **اگر محصول V1 نکرد → DEFERRED و بدون UI.**

OPS-083 یک step «شرطی» است: پیاده‌سازی فقط با تأییدِ ثبت‌شدهٔ محصول برای V1 مجاز است. شرط، یک مصوبهٔ امضاشده است — نه حدس مهندسی.

## 2. ارزیابی گیت — جست‌وجوی جامع شواهد (تازه، در همین step)

| # | منبع بررسی | پرسش | نتیجه |
|---|---|---|---|
| 1 | `docs/operations/OPS-004-IMPLEMENTATION-REPORT.md` (دفتر تصمیمات امضاشده، ۲۲ ردیف + الحاقیهٔ ردیف ۲۳) | آیا ردیفی نوشتن پلن دارویی توسط پزشک را در V1 تصویب کرده؟ | **خیر.** ردیف 13 فقط ایجاد `user_profiles.doctors` را (RESOLVED-BY-SPEC) پوشش می‌دهد؛ تنها تصمیم writeِ الحاقی، ردیف 23 (چرخهٔ Refill، Q&A امضاشدهٔ مالک 2026-09-11) است. هیچ Q&A/امضایی برای plan-write وجود ندارد. |
| 2 | Spec L143 («قواعد نقش‌ها») | قاعدهٔ تغییر درمان | «**جعل هویت پزشک ممنوع؛ بدون policy صریح، تغییر درمان ممکن نیست**» — یعنی بدون policy صریحِ مصوب، نوشتن ممنوع است. |
| 3 | Spec §28 (Deferred) | آیا plan-write در فهرست معوقات صریح است؟ | بخشی از دامنهٔ بالینی سنگینِ V1-مشروط؛ مصوبه‌ای ثبت نشده. |
| 4 | grep سراسری `src/`, `docs/`, `test/`, پنل | هرگونه اثر plan-write پزشک | **۰ نتیجه** — هیچ route/DTO/permission/تستی وجود ندارد. |
| 5 | OpenAPI (`openapi-v1.yaml`) | مسیر `/doctor/patients/{patientId}/plans` یا مشابه | **ثبت نشده.** |
| 6 | مایگریشن‌های مجوز | inventory کامل `doctor.*` | فقط: `doctor.profile.manage` (OPS-013) · `doctor.patients.view` (OPS-081) · `doctor.conversation.read/send` (OPS-082). هیچ `doctor.plans.*` وجود ندارد و توسط این step ساخته نشد. |
| 7 | سابقهٔ فرایند تصمیم (الگوی ردیف 23) | تصمیم write چگونه امضا می‌شود؟ | فقط با Q&A ساختاریافتهٔ مالک محصول + ثبت در دفتر OPS-004. این فرایند برای plan-write **طی نشده** است. |

**نتیجهٔ گیت:** شرط «اگر V1» برقرار نیست ⇒ طبق رودمپ و طبق قانون ایستادهٔ فاز ۸ (`OPS-083 DEFERRED unless signed V1 approval exists in repo`)، تنها مسیر مجاز: **DEFERRED**.

## 3. پیامد — چه چیزی عمداً ساخته نشد

- **هیچ endpoint** (`POST/PATCH /doctor/patients/:id/plans` وجود ندارد).
- **هیچ UI** (هیچ editor/diff-preview/confirmation در پنل ساخته نشد).
- **هیچ فیلد/ستون/جدول جدیدی** در `medication.*` اضافه نشد.
- **هیچ permission/migration جدیدی** برای نوشتن پلن ساخته نشد.
- رفتار فعلی دست‌نخورده ماند: پلن‌ها همان مسیرهای موجود patient/caregiver/pharmacist را دارند؛ پزشک فقط خواندنِ حداقلیِ سطح L1 (OPS-081) دارد.

## 4. مسیر قفل‌شدهٔ پیاده‌سازی (هنگام رفع DEFER — تا مصوبه شود، هیچ‌کس مسیر موازی نسازد)

در صورت تأیید آیندهٔ مالک محصول، پیاده‌سازی **فقط** با این قیود مجاز است (locked by roadmap):

1. Controller جدید در namespace دکتر با `@Permissions` (قاعدهٔ arch-test) + گیت رابطه (اتصال فعال `type='doctor'` از `connections`)؛ **هرگز** `controller → repository` مستقیم.
2. نوشتن فقط از طریق **همان `MedicationPlan` service** با actor=doctor.
3. زمان‌بندی فقط از طریق **`ReminderCoreService.createForActor/cancelForActor`** — هیچ manual scheduler.
4. history (before/after) + audit `medication.plan.create/update/delete` با before/after.
5. UI: plan editor با **confirmation + diff preview**؛ هیچ فرم «ذخیرهٔ مستقیم».
6. e2e: write→read→audit→reminder via ReminderCore (assert `scheduled_occurrences`) + deny غیرمتصل + ماتریس نقش.
7. مایگریشن مجوز افزوده (`doctor.plans.*`) + up/down/up.

## 5. اثر بر حکم فاز ۸

- فاز ۸ با آیتم معوق بسته می‌شود: حکم نهایی گزارش = `PHASE 8 COMPLETE WITH DEFERRED ITEMS`.
- این سند تنها آرتیفکت OPS-083 است؛ هیچ دلتای کدی در بک‌اند/پنل از این step وجود ندارد.
