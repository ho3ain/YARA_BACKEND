# Care Circle — معماری فعلی بک‌اند

**تاریخ:** ۲۰۲۶-۱۱-۰۲
**وضعیت: `BACKEND FOUNDATION INCOMPLETE`**

این سند وضعیت کد موجود را توصیف می‌کند، نه اثبات کامل همه مسیرها. نتیجه و پوشش آزمون در [Closure Verification](CARE-CIRCLE-BACKEND-CLOSURE-VERIFICATION-2026-11.md) است.

## مرز هویت، رابطه و رضایت

- Actor شناسه حساب احرازشده JWT است؛ Subject شناسه Patient صاحب داده است. برای caregiver، `Connection` باید به همان Patient و هر دو شناسه account/profile caregiver اشاره کند، active باشد، `revoked_at` نداشته و منقضی نشده باشد.
- مجوز در **Connection جاری** و در snapshot رضایت جاری همان رابطه، subject، actor و policy version باید هر دو برقرار باشد. snapshot جایگزین مجوز جاری نیست. `PatientCaregiver` فقط projection سازگاری است و نباید مجوز بدهد.
- رضایت per-relationship در `user_profiles.relationship_consents` شامل `subject_user_id`, `actor_user_id`, `relationship_id`, `revision`, `policy_version`, `permission_snapshot`, `status`, `granted_at`, `granted_by`, `revoked_at`, `revoked_by` است. فقط بیمار صاحب حساب می‌تواند grant/withdraw کند.
- حذف رابطه از مسیر caregiver و مسیر عمومی، رضایت جاری را withdraw می‌کند. افزودن مجدد از مسیر بیمار، Connection جدید با ID تازه می‌سازد؛ رضایت رابطه قبلی به رابطه جدید منتقل نمی‌شود. دعوت قدیمی‌تر از revoke نمی‌تواند رابطه را احیا کند.
- مهاجرت legacy فقط روابط فعال orphan را bridge می‌کند، به revoked جان دوباره نمی‌دهد و consent نمی‌سازد. تعارض duplicate فعال باید پیش از migration رفع شود. Patient بدون حساب و بدون رضایت معتبر فعلاً fail-closed است؛ guardian مدل نشده است.
- نوع هدف Connection برای caregiver/doctor شناسه profile بیمار است، اما در قرارداد pharmacy شناسه account بیمار استفاده می‌شود؛ نباید این دو namespace را یکی فرض کرد.

## جدول کامل استلزام مجوزها

در جدول زیر هر مجوز، **خودش** را نیز می‌دهد؛ ستون دوم فقط موارد اضافی است. هیچ زنجیرهٔ دیگری مجاز نیست. `edit_*`های V1 فقط اگر صریحاً وجود داشته باشند به همان حوزه نگاشت می‌شوند. `view_mood`, `log_mood`, `view_symptoms`, `log_symptoms`, `edit_symptoms` پیش‌فرض خاموش‌اند؛ report، adherence و receiveها نیز پیش‌فرض خاموش‌اند. Permissionها در snapshot و Connection جداگانه اعمال می‌شوند.

| مجوز صریح | مجوزهای اضافی همان حوزه |
|---|---|
| `view_profile` | — |
| `edit_profile` | — |
| `view_medications` | — |
| `log_medications` | `view_medications` |
| `manage_medication_plan` | `edit_medications`, `log_medications`, `view_medications` |
| `edit_medications` | `manage_medication_plan`, `log_medications`, `view_medications` |
| `view_measurements` | — |
| `log_measurements` | `view_measurements` |
| `manage_measurement_plan` | `edit_measurements`, `log_measurements`, `view_measurements` |
| `edit_measurements` | `manage_measurement_plan`, `log_measurements`, `view_measurements` |
| `view_activities` | — |
| `log_activities` | `view_activities` |
| `manage_activity_plan` | `edit_activities`, `log_activities`, `view_activities` |
| `edit_activities` | `manage_activity_plan`, `log_activities`, `view_activities` |
| `view_mood` | — |
| `log_mood` | `view_mood` |
| `view_symptoms` | — |
| `log_symptoms` | `view_symptoms` |
| `edit_symptoms` | `log_symptoms`, `view_symptoms` |
| `view_routines` | — |
| `manage_routines` | `edit_routines`, `view_routines` |
| `edit_routines` | `manage_routines`, `view_routines` |
| `manage_care_tasks` | — |
| `view_reports` | — |
| `view_adherence` | — |
| `receive_reminders` | — |
| `receive_followups` | — |
| `receive_alerts` | — |
| `manage_reminders` | — |
| `manage_caregivers` | — |

در نتیجه `manage` حوزه درمان، report/adherence/receive/profile یا حوزه دیگر نمی‌دهد؛ `view_reports` و `view_adherence` به هم تبدیل نمی‌شوند. فایل `caregiver-permission.policy.spec.ts` تمام ۳۰×۳۰ جفت را با جدول مستقل بررسی می‌کند. این تست جایگزین آزمون تمام endpointها نیست.

## درمان و خواندن حساس

| سطح | پیاده‌سازی فعلی | حد اثبات |
|---|---|---|
| Medication | `medication/my` برای فهرست/جزئیات و CRUD، plans، inventory و intake از resolver استفاده می‌کند. Intake با actor واقعی، plan متعلق به دارو، کلید/fingerprint و قفل رابطه، consent، inventory، audit و projection adherence هم‌تراکنشی است. | برای intake، replay و race مثبت/منفی و rollback آزموده شده است؛ سایر CRUD/plan/inventoryها هنوز در برابر race و تمام مالکیت‌ها اثبات نشده‌اند. |
| Measurement | `measurement/records` POST با قفل مجوز و audit، GET با resolver و scope بیمار؛ `measurement/plans` POST/GET جداست. | record/replay/race آزموده شد؛ plan و همه readها جداگانه اثبات نشده‌اند. |
| Activity | `activities/logs` POST با مجوز LOG و قفل؛ plans POST/PATCH و stats با مجوز حوزه. | مالکیت plan و رد replay پس از withdrawal آزموده شد؛ plan/reminder و race آن ناتمام است. |
| Symptoms/Mood | `symptom-logs` نوشتن علائم و در صورت mood_score، مجوز LOG_MOOD را مستقل می‌خواهد؛ خواندن رکورد ترکیبی هر دو VIEW را می‌خواهد. `symptoms/plans` مجوز symptom دارد. | log/replay و عدم نشت mood آزموده شد؛ API مستقل mood-only وجود ندارد و plan/race کامل نیست. |
| Report/Adherence | `care-reports/:patientId/intakes` و `.../adherence` مجوز مستقل و query subject-scoped دارند. گزارش جدید read و audit را تحت قفل رابطه/consent انجام می‌دهد. | گزارش و race منتخب آزموده شد؛ تمام endpointهای پیشین adherence/progress از نظر race و audit کامل اثبات نشده‌اند. |

منبع intake `patient` یا `caregiver` از هویت معتبر سرور مشتق می‌شود؛ مدل امکان `device`, `imported`, و مقدار legacy ناشناخته را دارد، اما در این مأموریت مسیر ingest و اثبات کامل device/imported ساخته نشده است. `taken_at` زمان رویداد، `created_at` زمان ثبت و `synced_at` جدا هستند؛ ثبت فعلی sync timestamp را جعل نمی‌کند.

## اعلان، CareTask و audit

- REMINDER و ESCALATION برای caregiver به‌ترتیب نیازمند `receive_reminders` و `receive_alerts` هستند؛ نوع اجرایی follow-up وجود ندارد و fail-closed است. Inbox به حساب actor محدود و visibility در زمان خواندن بررسی می‌شود.
- Dispatch پیش از فراخوانی provider، رابطه و رضایت را بررسی و هنگام فراخوانی قفل می‌کند. برای پیام خارجی دارای patient، subject/body خنثی و metadata/شناسه سلامت حذف می‌شوند. Push/SMS بدون provider واقعی `FAILED` هستند؛ SMTP فقط در صورت پذیرش واقعی `ACCEPTED` است، نه الزاماً delivered.
- نگه‌داشتن قفل DB در زمان network call نیازمند timeout عملیاتی و طراحی crash recovery است. ارسال exactly-once و race همه کانال‌ها اثبات نشده است.
- CareTask در create و mutationها رابطه/مجوز را بررسی و audit تغییر را در تراکنش ثبت می‌کند. فقط create دارای کلید idempotency با fingerprint است؛ سایر mutationها هنوز این قرارداد عمومی را ندارند.
- برخی مشاهده‌های حساس و عملیات درمانی legacy هنوز audit کامل یا atomic ندارند. اتکا به وجود AuditService بدون اثبات اتصال تراکنشی کافی نیست.
