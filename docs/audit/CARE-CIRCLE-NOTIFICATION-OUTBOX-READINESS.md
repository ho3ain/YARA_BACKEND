# آمادگی اعلان و outbox

**تاریخ:** ۲۰۲۶-۱۱-۰۳ · **وضعیت کلی: `OPEN`** · Provider واقعی: **NOT VERIFIED**.

## مسیر اجرایی و مرزها

`NotificationCreatorService` ردیف را ذخیره و سپس به BullMQ enqueue می‌کند؛ این دو یک تراکنش اتمیک DB/Redis نیستند. `NotificationCronService` ردیف‌های خارجی PENDING قدیمی‌تر از ۱۵ دقیقه را در دورهٔ پنج‌دقیقه‌ای، batch حداکثر ۱۰۰، مجدداً enqueue می‌کند و `in_app` را مستثنا می‌کند. این recovery بازهٔ save/enqueue را کاهش می‌دهد، اما transactional outbox کامل یا اثبات همه failure modeها نیست.

Dispatcher برای attempt کلید پایدار و claim شرطی دارد؛ هنگام ارسال با manager تراکنش جاری relationship/consent/permission و preferences را دوباره می‌سنجد. `REMINDER` به `receive_reminders` و `ESCALATION` به `receive_alerts` نیاز دارد. `receive_followups` در enum وجود دارد ولی نوع/مسیر ارسال follow-up فعلی پیاده نیست و fail-closed است؛ آن را قابلیت ارسال‌شده حساب نکنید. preferences ناموجود برای push/email پیش‌فرض true، برای SMS false است؛ این جایگزین تصمیم و همگام‌سازی مجوز OS/APP نیست.

برای notification دارای `patient_id`، payload خارجی پیش از ارسال با متن خنثی جایگزین و metadata/شناسه‌های بالینی پاک می‌شود. این کنترل به‌تنهایی اثبات همه callerهای بدون subject یا همه داده‌های log/provider نیست.

## محدودیت مهم delivery

- BullMQ **at-least-once/retry** است، نه at-most-once. Claim پنج‌دقیقه‌ای قابل بازپس‌گیری است. اگر ارسال provider بیش از lease طول بکشد، worker دیگری ممکن است هم‌زمان بفرستد؛ اگر provider پذیرفته و process قبل از ثبت نتیجه crash کند، نتیجه نامعلوم است و replay می‌تواند duplicate بسازد.
- claim از دو finalization هم‌زمان در محدودهٔ token محافظت می‌کند، ولی provider-side deduplication، reconciliation، timeout قابل لغو و سیاست outcome نامعلوم را ثابت نمی‌کند. یک `Promise.race` بدون لغو واقعی provider این مشکل را حل نمی‌کند.
- فراخوانی provider در transaction و زیر قفل authorization انجام می‌شود؛ این باعث ترتیب مشخص با revoke می‌شود، اما latency/قفل طولانی و crash/timeout را حل نمی‌کند.
- Provider exception در dispatcher به `FAILED` نهایی شده و لزوماً exception به Bull برای retry نمی‌رسد؛ تعریف transient/permanent، backoff/dead-letter و بازپخش امن end-to-end کامل نیست. `PROVIDER_ACCEPTED` با `DELIVERED` متفاوت است. Provider outcome نامعلوم نباید به‌عنوان delivery موفق شمرده شود.
- Push و SMS integration واقعی و SMTP sandbox/credentials در اختیار نبودند. تست logging transport و failure واقعی سیستم برای provider تنظیم‌نشده، مدرک تحویل خارجی نیست.

## شواهد و کار باقیمانده

`test/notification-delivery-truth.e2e-spec.ts` pipeline واقعی DB/Redis را برای provider پیکربندی‌نشده، status و نداشتن timestamp موفق، active/no-device، dedup عادی و authorization نقش پوشش می‌دهد. `test/care-circle-revocation-sync.e2e-spec.ts` بخشی از revalidation و payload خنثی را پوشش می‌دهد. contract/fault، crash-after-send، زمان‌بندی claim expiry، transient/permanent retry، dead-letter، provider idempotency و race با revoke باید با DB/Redis واقعی و provider sandbox معتبر جداگانه اثبات شوند. انتخاب تضمین رسمی و دسترسی sandbox در [decision records](CARE-CIRCLE-DECISION-RECORDS.md) باز است.
