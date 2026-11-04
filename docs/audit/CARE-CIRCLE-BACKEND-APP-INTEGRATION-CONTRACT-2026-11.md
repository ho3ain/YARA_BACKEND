# قرارداد موقت API برای Care Circle

**تاریخ:** ۲۰۲۶-۱۱-۰۲
**وضعیت: `BACKEND FOUNDATION INCOMPLETE`**

این قرارداد فقط برای بررسی و هماهنگی آینده است؛ مجوز انتشار یا اتصال production نیست. APP/PANEL/WEBSITE در این مأموریت تغییر نکرده‌اند. همه مسیرهای زیر JWT معتبر می‌خواهند و actor از token گرفته می‌شود، نه از `user_id` ارسالی کلاینت.

## رضایت مرتبط با رابطه

| روش | مسیر | نقش/رفتار |
|---|---|---|
| GET | `/relationship-consents/:connectionId` | فقط subject صاحب حساب؛ state همان رابطه. |
| PUT | `/relationship-consents/:connectionId` | فقط subject؛ body شامل `policy_version: "v1.1"` و `permissions` دقیقاً برابر مجموعه permission جاری Connection است؛ mismatch/version ناسازگار `409`. |
| DELETE | `/relationship-consents/:connectionId` | فقط subject؛ withdraw همان رابطه، بدون لغو رضایت caregiver دیگر. |

بعد از ایجاد Connection، دسترسی caregiver تا grant صریح consent fail-closed است. پس از revoke و افزودن مجدد رابطه، باید ID جدید و رضایت جدید گرفته شود. Client نباید snapshot را جای permission جاری یا نشانه دسترسی دائمی بداند. Patient بدون account و guardian فعلاً پشتیبانی نمی‌شوند.

## گزارش و adherence

| روش | مسیر | مجوز caregiver |
|---|---|---|
| GET | `/care-reports/:patientId/intakes` | `view_reports` |
| GET | `/care-reports/:patientId/adherence` | `view_adherence` |

`patientId` شناسه patient profile است، نه account یا caregiver. Queryهای مجاز: `from`, `to` به فرمت تاریخ معتبر، `patient_medication_id` UUID و `limit` بین ۱ تا ۱۰۰. پارامتر ناشناخته رد می‌شود؛ `limit` در endpoint intake اعمال می‌شود و aggregate adherence از آن برای محدودکردن count استفاده نمی‌کند. نتیجه همیشه subject-scoped است. گزارش intake شامل `attribution.source`, `recordedByUserId`, `recordedAt`, `eventTime`, `syncedAt` است؛ `unknown` به معنی داده قدیمی نامشخص است، نه حدس patient یا caregiver. `device`/`imported` هنوز مسیر ingest اثبات‌شده ندارند و sync timestamp فعلی ممکن است `null` باشد.

## ثبت و replay عملیات منتخب

| روش | مسیر | مجوز | کلید |
|---|---|---|---|
| POST | `/medication/my/intake?patient_id=...` | `log_medications` | header اختیاری `Idempotency-Key` |
| POST | `/measurement/records` | `log_measurements` | header اختیاری `Idempotency-Key` |
| POST | `/activities/logs` | `log_activities` | header اختیاری `Idempotency-Key` |
| POST | `/symptom-logs` | `log_symptoms` و، در صورت داشتن mood، `log_mood` | header اختیاری `Idempotency-Key` |
| POST | `/care-tasks` | `manage_care_tasks` برای caregiver | header یا `idempotencyKey` body؛ اگر هر دو داده شوند باید برابر باشند. |

کلید فقط برای یک actor، subject و payload ثابت استفاده شود. تکرار با payload متفاوت `409` است؛ پیش از replay، دسترسی جاری دوباره بررسی می‌شود. کلید به‌تنهایی تضمین retry-safe بودن بقیه endpointها را نمی‌دهد. `adherence_status` در پاسخ intake فقط به بیمار یا caregiver دارای `view_adherence` نشان داده می‌شود؛ در غیر این صورت `null` است. تغییر دارو/plan، inventory، refill و mutationهای دیگر CareTask هنوز قرارداد idempotency و race سراسری ندارند.

در envelope مسیرهای تست‌شده، خطاهای `RELATIONSHIP_REVOKED`, `RELATIONSHIP_EXPIRED`, `CONSENT_WITHDRAWN`, `PERMISSION_REVOKED`, `SUBJECT_ACCESS_DENIED` در `code` و `details.retryable: false` ارائه می‌شوند. Client نباید بدون تصمیم تازه بیمار عملیات ردشده را بی‌نهایت retry کند. `401` احراز هویت و `409` تضاد payload/version را جدا مدیریت کنید. رفتار همه legacy endpointها هنوز استانداردسازی/اثبات نشده است.

## رابطه، task و اعلان

- `POST /connection-requests`, `POST /connection-requests/:id/accept`, `PATCH /connections/:id/permissions`, `DELETE /connections/:id` lifecycle عمومی‌اند؛ caregiver و doctor به profile ID بیمار، pharmacy به account ID بیمار متکی است.
- `GET/POST /care-tasks`, `GET/PUT /care-tasks/:id`, و `POST .../:id/assign|complete|cancel|confirm` وجود دارند. `complete` با `patient_confirmed: true` جعل تأیید است و رد می‌شود؛ تأیید فقط توسط بیمار واقعی از `confirm` انجام می‌شود. Mutationهای پس از create هنوز idempotency-key یکسان ندارند.
- Inbox با `GET /notifications`, `GET /notifications/:id`, `GET /notifications/unread-count`, و `PUT /notifications/:id/read` متعلق به actor است؛ پس از revoke یا حذف permission، clinical notification ممکن است دیگر دیده نشود. دریافت reminder/alert نیازمند permission مستقل است. Follow-up نوع delivery فعلی ندارد.
- Push/SMS واقعی در backend حاضر نیست. `FAILED` به معنی ارسال موفق یا تحویل نیست؛ SMTP `ACCEPTED` نیز تحویل به inbox را ثابت نمی‌کند. متن lock-screen پیام بیمار عمداً بدون جزئیات سلامت است.

جزئیات permissionها، موارد fail-closed و نواقص در [معماری](CARE-CIRCLE-BACKEND-FINAL-ARCHITECTURE-2026-11.md) و [Closure](CARE-CIRCLE-BACKEND-CLOSURE-VERIFICATION-2026-11.md) آمده‌اند.
