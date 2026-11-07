# YARA — Pharmacist Services

# سوالات تصمیمگیری مالک محصول / حقوقی / مالی / انتشار

**نسخه:** ۱.۰ — ۲۰۲۶-۱۱-۰۶  
**هدف:** تفکیک گپهای باز به «نیازمند تصمیم شما» و «قابل انجام بدون تصمیم جدید»، و آمادهکردن سوالات دقیق برای پاسخدهی یکجا.  
**قاعدهٔ مهم:** هیچ مقدار محصولی، مالی، پزشکی یا حقوقی در این فایل بهعنوان «تصمیم قطعی» ثبت نشده است. تا دریافت پاسخ، رفتار سیستم **fail closed** باقی میماند.  
**امنیت:** لطفاً Credentials، Token، کلید امضا یا اطلاعات حساس PSP/Scanner را در این فایل یا چت نفرستید؛ فقط نام Provider، کشور/قضایی، و «روش تحویل امن» را اعلام کنید.

---

## ۰. خلاصهٔ تفکیک

| دسته                       | IDها                         | نیاز به تصمیم شما؟           | توضیح                                                                                |
| -------------------------- | ---------------------------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| تصمیم محصول/مالی/حقوقی     | D-03, D-04, D-05, D-08, D-09 | **بله، مستقیم**              | تعرفه، SLA، Refund، متن ایمنی، Consent حقوقی                                         |
| تصمیم Scope مالی           | D-06                         | **بله، اولین سوال همین است** | آیا Settlement داخل لانچ است یا صریحاً خارج از Scope؟                                |
| انتخاب/تأیید وندور + مجوز  | D-01/D-02, D-07, D-12, D-13  | **بله، بهصورت انتخاب/تأیید** | انتخاب درگاه/Scanner/Stack و مجوز Staging/Production                                 |
| تأیید نهایی Scope آینده    | D-10, D-14                   | **یک تأیید ساده لازم است**   | شما قبلاً «خارج از Scope» را اعلام کردهاید؛ فقط باید مسدودبودن مسیرها تأیید شود      |
| یادآوری خارج از فهرست پیام | D-11                         | **بله، اگر جزو لانچ است**    | قالب اعلان/Locale در Decision Register قبلی باز است ولی در فهرست این پیام نیامده بود |
| اجرای فنی بدون تصمیم جدید  | بخش «پیوست الف»              | **خیر**                      | بعد از پاسخهای بالا، پیادهسازی/تست/داکیومنت توسط من انجام میشود                      |

---

## ۱. سوال D-06 — اول پاسخ دهید: Settlement داخل لانچ هست یا نه؟

این سوال وضعیت بقیهٔ سوالات مالی را تغییر میدهد.

### D-06-Q0 (الزامی)

کدام گزینه را تأیید میکنید؟

- **گزینه A — پیشنهاد مهندسی:** Settlement/تسویه خودکار با داروساز **خارج از Scope لانچ Sprint 1** باشد؛ سیستم فقط `commission_minor` و `provider_share_minor` را بهصورت Integer و قابل Reconciliation ثبت کند، هیچ ادعای «پرداخت خودکار به داروساز» وجود نداشته باشد، و D-06 به `OUT OF SCOPE / NOT IMPLEMENTED` منتقل شود.
- **گزینه B:** Settlement از روز اول داخل لانچ است ⇒ D-06 تبدیل به **P0 Release Blocker** میشود و باید به سوالات D-06-Q1 تا D-06-Q7 پاسخ دهید.

**Safe default تا زمان پاسخ:** گزینه A اعمال نمیشود؛ فقط «عدم انجام هرگونه تسویه خودکار» برقرار است. هیچ پرداختی شبیهسازی یا جعل نمیشود.

### اگر گزینه B انتخاب شد، لطفاً پاسخ دهید:

1. **D-06-Q1:** پول ابتدا به چه حسابی واریز میشود؟ حساب YARA، حساب امانی/Escrow، یا مستقیم PSP به Provider؟
2. **D-06-Q2:** سهم داروساز دقیقاً چگونه محاسبه میشود؟ همان `provider_share_minor` اسنپشات است یا فرمول/گرد کردن/مالیات جداگانه دارد؟
3. **D-06-Q3:** زمان تسویه چیست؟ روزانه/هفتگی/ماهانه/پس از Completion/پس از دورهٔ اعتراض؟ معیار «زمان» از کدام Policy خوانده شود؟
4. **D-06-Q4:** تسویه ناموفق چگونه مدیریت شود؟ retry، صف مغایرت، مسدودسازی Provider، یا اعلان ادمین؟ چه کسی تصمیم نهایی میدهد؟
5. **D-06-Q5:** کارمزد PSP، مالیات، کسورات قانونی و گرد کردن چگونه لحاظ شوند؟ آیا قبل یا بعد از محاسبهٔ سهم Provider اعمال میشوند؟
6. **D-06-Q6:** گزارش مالی و مغایرتگیری شامل چه موجودیتهایی باشد؟ Case، Payment Intent، Gateway Transaction، Payment، Refund، Commission، Provider Share، Financial Event، Settlement Run؟
7. **D-06-Q7:** Refund پس از تسویه چه اثری دارد؟ بازگشت از Provider، بدهکارکردن تسویهٔ بعدی، یا مغایرت دستی؟ آیا Refund پس از Settlement اصلاً مجاز است؟

---

## ۲. سوالات Release Blocker نیازمند تصمیم مستقیم شما

### D-03 — تعرفه، ارز، کمیسیون

1. مبلغ پایهٔ مشاوره متنی چقدر است و در کدام واحد پولی؟ `amount_minor` و `currency` دقیقاً چه مقادیری داشته باشند؟
2. `commission_bps` چند است؟ آیا `provider_share_minor = amount_minor - commission_minor` تأیید میشود؟
3. آیا مالیات/کارمزد PSP داخل مبلغ نمایشی به بیمار است یا جداگانه محاسبه میشود؟
4. `effective_from` تعرفه چه تاریخی باشد و چه کسی آن را تصویب میکند؟
5. آیا نسخهٔ اول فقط `standard` دارد یا `priority/guaranteed` هم باید تعرفهٔ جدا داشته باشند؟
   6.گرد کردن/رند کردن در واحد minor چگونه باشد؟ آیا `Math.floor` فعلی برای Commission تأیید میشود؟
6. تغییر تعرفهٔ جدید روی Case/ Payment قدیمی اثر بگذارد؟ **پیشنهاد مهندسی:** خیر، فقط Snapshot جدید برای آینده.

**Safe default:** بدون Pricing active/validated/effective، `submit` و `payment` fail closed هستند.

---

### D-04 — SLA و Timeoutها

1. مقادیر دقیق این پنج فیلد چیست: `acceptance_due_minutes`, `first_response_due_minutes`, `final_answer_due_minutes`, `patient_reply_due_minutes`, `warning_minutes`؟
2. تعریف «شروع» و «پایان» هر کلاک چیست؟ پرداخت موفق، ثبت Case، Accept، اولین پیام، یا پاسخ نهایی؟
3. هنگام `awaiting_patient` آیا ساعت داروساز دقیقاً به اندازهٔ تأخیر بیمار **Pause/Resume** شود؟ پیادهسازی فعلی همین است؛ تأیید میکنید؟
4. نقض SLA چه اقدامی داشته باشد؟ فقط ثبت/هشدار/اعلان، یا تغییر وضعیت/ارجاع/Refund خودکار؟ **پیشنهاد مهندسی:** فقط ثبت و اعلان؛ هیچ اقدام مالی/پزشکی خودکار.
5. Case بدون Assignment، پاسخندادن Pharmacist، پاسخندادن Patient، Worker با تأخیر، Job تکراری، لغو وسط SLA، و تغییر Policy وسط پرونده دقیقاً چه رفتاری داشته باشند؟
6. آیا `priority/guaranteed` در لانچ هستند یا فقط ساختارشان آماده بماند؟
7. `assignment_offer_ttl_minutes` و `payment_reconciliation.stale_after_minutes` جزو همان Policy SLA هستند یا Policy جداگانه؟

**Safe default:** بدون SLA active/validated/effective، submit متوقف و صف تخصیص بدون Offer معتبر باقی میماند.

---

### D-05 — Refund / لغو / بازپرداخت

1. دلایل مجاز Refund دقیقاً کداماند؟ لیست `allowed_reasons` را تأیید کنید.
2. `automatic_refunds_enabled=false` بهعنوان Safe Default تأیید میشود؟ یعنی هیچ Refund خودکاری بدون ادمین مجاز انجام نشود.
3. `partial_refund_enabled` برای لانچ `true` است یا `false`؟
4. تکلیف این سناریوها چیست: رد توسط Pharmacist، عدم تخصیص Pharmacist، لغو Patient، لغو Pharmacist، عدم پاسخ در SLA، شکست فنی، پرداخت موفق با ایجاد نشدن Case، Callback دیرهنگام؟
5. Refund کامل، جزئی، ناموفق و Pending هرکدام چه وضعیت مالی/پرونده/اعلان داشته باشند؟
6. `refund_approval_permission` همان `service_case.finance.manage` بماند یا Permission جدا تعریف شود؟
7. آیا Chargeback/Dispute از PSP هم درScope لانچ است؟ اگر بله، Adapter و جدول مغایرت جدا لازم است.
8. Refund پس از Settlement ➜ به D-06-Q7 وابسته است؛ تا تصمیم D-06، آن را Blocked نگه داریم؟

**Safe default:** فقط Refund دستی، با دلیل تأییدشده، Permission زنده، Ledger و Gateway نتیجهٔ واقعی؛ خطای Gateway هرگز «موفق» محسوب نمیشود.

---

### D-08 — سیاست ایمنی، اورژانس و Referral ⚠️ بالاترین حساسیت

1. متن فارسی تأییدشدهٔ `scope_notice_fa`, `emergency_notice_fa`, `consultation_notice_fa` چیست و چه کسی/کدام مرجع پزشکی-حقوقی آن را تصویب میکند؟
2. `emergency_topic_keys` دقیقاً کدام Topicها هستند؟ آیا صرفاً flag ادمین کافی است یا لیست بالینی تاییدشده لازم است؟
3. `allowed_referral_domains` کداماند؟ `medical_services`، `emergency_guidance`، یا مسیر رسمی بیرونی؟ آیا ارجاع به `115`/اورژانس کشور هدف مجاز است؟ لطفاً مرجع رسمی را مشخص کنید.
4. بازار/حوزهٔ قضایی کدام است؟ ایران، آلمان، یا چندکشور؟ متن و مسیر اورژانس براساس همان قضایی تأیید شود.
5. آیا «هیچ تشخیص خودکار از متن کاربر» انجام نشود و اورژانس فقط از flag Policy بیاید؟ پیادهسازی فعلی همین است؛ تأیید میکنید؟
6. آیا «هیچ وعدهٔ پاسخ فوری داروساز» در متن اعلان/پیام وجود نداشته باشد؟
7. حداقل دادهٔ مجاز برای انتقال به سرویس دیگر چیست؟ آیا رضایت صریح بیمار قبل از انتقال لازم است؟
8. آیا ارجاع خودکار بدون Policy و بدون Actor انسانی ممنوع باشد؟ **پیشنهاد مهندسی:** بله، ممنوع.
9. Retention و Audit پیامهای ایمنی/ارجاع چقدر باشد؟

**Safe default:** بدون Safety Policy approved، submit اورژانسی/out-of-scope وارد صف عادی نمیشود و هیچ متن جعلی نمایش داده نمیشود.

---

### D-09 — Consent حقوقی ⚠️ بالاترین حساسیت

1. متن نهایی Consent و `text_version` چیست؟ چه کسی آن را حقوقی تأیید میکند؟
2. `approved_purposes` دقیقاً کدام Purposeها را شامل شود؟ آیا این پنج مورد جداگانهاند: شروع مشاوره، پردازش داده سلامت، مشاهدهٔ سوابق، پیوستها، اعلانها/اشتراک با Provider؟
3. `approved_scopes` برای هر Purpose چیست؟ مثلاً `consultation_data`, `health_record_summary`, `attachments`, `notifications`.
4. `max_ttl_minutes` و `expires_at` چگونه تعیین شوند؟ آیا TTL از Policy باشد یا انتخاب بیمار با سقف Policy؟
5. سن قانونی/ولیّ/Guardian چگونه بررسی شود؟ آیا در لانچ Sprint 1 اصلاً وارد Scope شود؟
6. لغو Consent دقیقاً چه اثری داشته باشد: فقط جلوگیری از دسترسیهای آینده، یا قطع دسترسیهای جاری و Workerها هم؟
7. آیا History Consent باید Immutable بماند و فقط رویداد جدید `revoked/expired/superseded` ثبت شود؟ پیادهسازی فعلی همین است؛ تأیید میکنید؟
8. آیا وجود پرونده/پرداخت بهتنهایی مجوز دسترسی به سوابق سلامت محسوب **نشود**؟ **پیشنهاد مهندسی:** بله، نشود.
9. Retention و قابل جستجوبودن Audit رضایت چقدر باشد؟

**Safe default:** تا تصویب متن/Scope، `approved_purposes` خالی میماند، Grant رد میشود، و هیچ API خواندن Health Record وجود ندارد.

---

## ۳. سوالات انتخاب وندور / مجوز / زیرساخت

### D-01 / D-02 — Gateway و Verification

1. کدام PSP/درگاه؟ آیا «درگاه موجود YARA» وجود دارد که معرفی شود، یا PSP جدید انتخاب شود؟
2. کشور/قضایی، ارزهای مجاز، و مدل تسویهٔ اولیه کدام است؟ آیا به D-06 گزینه A/B وابسته است؟
3. Sandbox، مستندات رسمی Verification، و الگوریتم امضای Callback در اختیار من قرار میگیرد؟ لطفاً فقط لینک/نام روش، بدون Secret.
4. Credentials از چه «روش تحویل امن» دریافت شود؟ متغیر محیط staging، Secret Manager، یا تحویل تیم Devops؟ **در چت/فایل نفرستید.**
5. `merchant_reference`, `payment_reference`, `authority`, `transaction_reference` کدام فیلد رسمی PSP هستند؟
6. TTL پرداخت، Replay Window، Timeout، Retry، و Reconciliation Interval چقدر باشد و از کدام Policy خوانده شود؟
7. آیا Callback حتماً امضادار باشد و `verifyCallback` قبل از `verify` اجرا شود؟ پیادهسازی فعلی همین است؛ تأیید میکنید؟
8. آیا Redirect/Callback مرورگر بهتنهایی هرگز موفقیت محسوب **نشود**؟ تأیید میکنید؟

**بخش بدون تصمیم بعد از پاسخ:** نوشتن Adapter واقعی، تست Sandbox، مقایسهٔ مبلغ/ارز/مرجع، Idempotency، Ledger، Audit و Report مالی توسط من انجام میشود.

---

### D-07 — Malware Scanner

1. کدام Scanner: ClamAV محلی، ICAP، سرویس ابری AV، یا سرویس امنیتی موجود YARA؟
2. محل استقرار، Credentials/Endpoint امن، و محیط تست بدافزار چیست؟ بدون ارسال Secret.
3. `max_attempts`, `lease_seconds`, Quarantine retention, Re-scan after Policy change از کدام Policy تأیید شوند؟
4. `fail_closed=true`، timeout/عدم دسترسی/نتیجهٔ نامعتبر = `scan_failed` و عدم دانلود، تأیید میشود؟
5. فایل `infected/rejected`: حذف فیزیکی، نگهداری امن در قرنطینه، یا Archive با Audit؟ مدت نگهداری؟
6. آیا نتیجهٔ `clean` فقط از Scanner واقعی پذیرفته شود و TestDouble مطلقاً Production نشود؟ تأیید میکنید؟

**بخش بدون تصمیم بعد از پاسخ:** اتصال Adapter، Worker claims، Scan Events، Retry/Lease/Dead-letter، Clean-only Download و تست منفی/مثبت توسط من انجام میشود.

---

### D-12 — Monitoring / Alert / On-call

1. Stack چیست: Prometheus/Grafana، Cloud Monitoring، یا سیستم موجود YARA؟
2. صاحب Dashboard و On-call کیست؟ اسامی/نقشها را اعلام کنید، نه دسترسیها.
3. آستانهٔ Alertها از همان Policyهای D-03/D-04/D-05 خوانده شود یا Policy جدا `observability` تعریف شود؟ مقادیر را تأیید میکنید؟
4. Retention متریکها/لاگها و سطح دسترسی تیم Support/Admin چقدر باشد؟
5. آیا «هیچ PHI/Token/محتوای پیام در Log/Metric/Queue» بهعنوان قاعدهٔ قطعی تأیید میشود؟
6. Runbook فعلی برای Outbox/Payment/Scan/SLA/DB کافی است یا Incident Playbook جدا لازم است؟
7. آیا `readiness` تا زمان حل D-01/D-07/D-03/D-04/D-08/D-09 صادقانه `blocked` بماند؟

**بخش بدون تصمیم بعد از پاسخ:** Export counters، Dashboard mapping، Alert rules، Correlation/Trace و اجرای Runbook توسط من انجام میشود.

---

### D-13 — مجوز Staging / Production

1. چه کسی مجوز استقرار Staging و Production را صادر میکند؟
2. دسترسی به محیط، Connection String و Secret Manager از چه مسیر امنی تحویل شود؟
3. آیا اجرای Migration روی Staging مجاز است؟ برنامهٔ Backup/Rollback و پنجرهٔ اجرا چیست؟
4. ترتیب انتشار: Staging → Canary → Production یا مستقیم Production؟ معیار Go/No-Go کیست؟
5. آیا تستهای Runtime/RLS/Concurrency روی Staging با همان `npm run test:pharmacist-runtime` تکرار شوند؟
6. آیا دادهٔ واقعی/Production مطلقاً تا قبل از این مجوز دستکاری نشود؟

**بخش بدون تصمیم بعد از پاسخ:** اجرای Migration/Verification/Regression/Report و بهروزرسانی Release Readiness توسط من انجام میشود.

---

## ۴. D-11 — یادآوری خارج از فهرست پیام شما

در `PHARMACIST_SERVICES_DECISION_REGISTER.md` قبلی، **D-11 قالب اعلان / Locale** نیز باز بود، ولی در فهرست این پیام نیامده است. برای جلوگیری از جا افتادن:

1. آیا قالب اعلان و Locale جزو **لانچ** هست؟
2. اگر بله: متن تأییدشدهٔ Subject/Body برای کدام رویدادها، کدام زبانها، کدام کانالها، و با کدام `template_version`؟
3. آیا Preferences کاربر و عدم نمایش PHI در Push/SMS/Email/Preview تأیید میشود؟
4. اگر خیر: صریحاً `OUT OF SCOPE` شود و Outbox بدون قالب همچنان `failed` بماند، نه اعلان جعلی.

**Safe default:** بدون `template_version` و `templates` تأییدشده، Outbox failed/retry میماند و هیچ اعلان ساختگی ارسال نمیشود.

---

## ۵. تأیید نهایی Scope آینده — نیاز به تصمیم جدید ندارد، فقط یک تأیید ساده

شما در پیام قبل اعلام کردهاید که موارد زیر لزوماً مانع لانچ Sprint 1 نیستند. لطفاً فقط یک بار تأیید کنید:

- **D-10:** دسترسی داروساز به Health Record فعلاً خارج از Scope بماند؛ هیچ API ضمنی/عمومی/از طریق Case یا Permission کلی expose نشود؛ فقط Consent Registry و مسدودسازی مسیر ناخواسته + Regression Test بماند.
- **D-14:** Medication Review، Real-time/WebSocket، Voice/Video و Subscriptionها به Sprint آینده موکول شوند؛ خارجکردن از Scope صرفاً «نداشتن UI» نباشد، بلکه Contract/Guard/Test مسدودکننده داشته باشد.
- **پاسخ پیشنهادی:** «تأیید میشود؛ مسیرهای ناخواسته مسدود بمانند و تست شوند.»

---

## ۶. پیوست الف — مواردی که بعد از پاسخها، نیاز به تصمیم جدید ندارند

اینها یا همینالان پیاده/تست شدهااند، یا پس از انتخاب وندور/تأیید Policy صرفاً اجرای فنیاند:

1. پیادهسازی Adapter Gateway/Scanner پس از انتخاب Provider و تحویل امن Credentials.
2. تست Sandbox، امضای Callback، مقایسهٔ مبلغ/ارز/مرجع، Idempotency، Ledger و Reconciliation.
3. اتصال Scanner، Quarantine Worker، Clean-only Download، Dead-letter، Retry/Lease.
4. ساخت Dashboard/Alert/Correlation/Trace پس از تعیین Stack و آستانهها.
5. اجرای Migration/RLS/Concurrency/Regression روی Staging پس از D-13.
6. بهروزرسانی OpenAPI، Decision Register، Test Report و Release Readiness پس از هر تأیید.
7. افزودن Regression Test برای «مسدود بودن مسیرهای D-10/D-14» بدون ساخت UI/API جدید.
8. تمام موارد Already Verified Locally: PostgreSQL Runtime، RLS v2، Ledger، Callback Ledger، Policy Snapshot، Consent Events، Outbox Attempts، Metrics، Authorization Matrix.

هیچکدام از اینها نیاز به پرسش مجدد از شما ندارند، مگر اینکه پاسخ یکی از سوالات بالا مسیر فنی را عوض کند.

---

## ۷. قالب پیشنهادی پاسخ شما

لطفاً پاسخها را بهصورت شمارهدار و کوتاه برگردانید؛ نیازی به ارسال Secret نیست:

```text
D-06-Q0: A / B
D-06-Q1..Q7: (فقط اگر B)
D-03: ...
D-04: ...
D-05: ...
D-08: ...
D-09: ...
D-01/D-02: ...
D-07: ...
D-12: ...
D-13: ...
D-11: داخل لانچ / خارج از Scope
D-10/D-14: تأیید میشود / توضیح اصلاحی
```

پس از دریافت پاسخها، موارد «بدون نیاز به تصمیم» را همان مرحله اجرا میکنم و وضعیت هر ID را در `PHARMACIST_SERVICES_DECISION_REGISTER.md` و `PHARMACIST_SERVICES_RELEASE_READINESS.md` بهروز میکنم؛ تا آن زمان حکم نهایی **NOT READY** و رفتار سیستم **fail closed** باقی میماند.
