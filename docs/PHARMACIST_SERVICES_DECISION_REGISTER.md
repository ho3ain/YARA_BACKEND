# Decision Register — تصمیمات حلنشده

هیچ Policy تجاری، مالی، پزشکی یا حقوقی بدون مجوز بهعنوان تصمیم قطعی ثبت نشد. «Safe Default» رفتار فنی fail-closed است، نه تصمیم محصول.

| ID   | موضوع                                                | ابهام                                          | اثر فنی/تجاری/امنیتی                   | گزینهها                                            | پیشنهاد مهندسی                                           | Safe Default                            | مالک                       | اثر عدم تصمیم                              | وضعیت                 |
| ---- | ---------------------------------------------------- | ---------------------------------------------- | -------------------------------------- | -------------------------------------------------- | -------------------------------------------------------- | --------------------------------------- | -------------------------- | ------------------------------------------ | --------------------- |
| D-01 | درگاه پرداخت                                         | کدام PSP/کشور/ارز/commission settlement        | Adapter واقعی، امضای Callback، Sandbox | Zarinpal/بانکی/بینالمللی یا Provider موجود YARA    | Interface فعلی + adapter signed verification + sandbox   | Unconfigured fail-closed                | مالک محصول + مالک مالی     | پرداخت عملیاتی Blocked                     | BLOCKED EXTERNAL      |
| D-02 | Callback رسمی                                        | الگوریتم امضا/کلید/TTL/replay window           | امنیت مالی                             | HMAC/امضای PSP/mTLS                                | verifyCallback با secret از config امن                   | رد Callback بدون امضا                   | امنیت + PSP                | Verify واقعی Blocked                       | BLOCKED EXTERNAL      |
| D-03 | تعرفه و ارز                                          | مبلغ، currency، commission_bps، اثربخشی        | Price Snapshot/گزارش مالی              | مبلغ ثابت/لایهای/منطقهای                           | Snapshot نسخهدار + admin config                          | بدون Pricing active submit ممکن نیست    | مالک محصول/مالی            | Submit/Payment بسته                        | BLOCKED PRODUCT       |
| D-04 | SLA                                                  | acceptance/first/final/patient reply و warning | SLA clock/گزارش                        | Standard/Priority/Guaranteed                       | Policy نسخهدار و pause/resume                            | بدون SLA effective submit ممکن نیست     | مالک محصول                 | Submit بسته                                | BLOCKED PRODUCT       |
| D-05 | Refund Policy                                        | دلایل مجاز، خودکار/دستی، جزئی، SLA، cancel     | جلوگیری برداشت/بازپرداخت اشتباه        | خودکار/دستی/ترکیبی                                 | فقط دستی، دلیل+permission+Ledger، automatic=false الزامی | هیچ Refund خودکاری انجام نمیشود         | مالک محصول + حقوقی + مالی  | Refund عملیاتی Blocked                     | BLOCKED PRODUCT       |
| D-06 | Settlement                                           | چرخه تسویه Provider و Commission               | ProviderEarning/گزارش مالی             | روزانه/هفتگی/ماهانه                                | جدول جدا در فاز بعد، بدون تغییر Core                     | Not Implemented                         | مالک مالی                  | تسویه انجام نمیشود                         | NOT IMPLEMENTED       |
| D-07 | Scanner بدافزار                                      | ClamAV/ICAP/Cloud/قرنطینه/retention            | امنیت فایل سلامت                       | On-prem/Cloud/ثالث                                 | Adapter فعلی + quarantine fail-closed + staging test     | Unconfigured، فایلها قرنطینه            | امنیت + Infra              | Malware scanning Blocked                   | BLOCKED EXTERNAL      |
| D-08 | متن ایمنی/اورژانس                                    | متن تأییدشده، topic keys، referral domains     | Patient Safety/حقوقی                   | متن فارسی تاییدشده/مسیر ۱۱۵/پزشک                   | Policy config + هیچ تشخیص متنی خودکار                    | بدون Policy، submit/refusal fail-closed | مالک محصول + حقوقی + پزشکی | Submit بسته                                | BLOCKED PRODUCT/LEGAL |
| D-09 | Consent قانونی                                       | متن، purposes، scopes، TTL، سن رضایت           | حریم خصوصی                             | Consent جداگانه برای مشاوره/داده/سوابق/پیوست/اعلان | Consent Registry فعلی + approved_purposes خالی تا تأیید  | بدون purpose تاییدشده grant رد میشود    | حقوقی + محصول              | Health-record access عمداً Not Implemented | BLOCKED LEGAL         |
| D-10 | Health Record Access                                 | آیا داروساز به سوابق دسترسی دارد               | Least Privilege                        | بلی با scope/TTL/audit / خیر                       | در Sprint حاضر خیر؛ در آینده Permission+Consent مستقل    | هیچ API ضمنی وجود ندارد                 | مالک محصول + حقوقی         | قابلیت Not Implemented                     | NOT IMPLEMENTED       |
| D-11 | قالب اعلان/Locale                                    | متن، زبان، کانال، preferences                  | جلوگیری افشای PHI در Push/SMS          | in-app فقط/چندکاناله                               | in-app فعلی + template version + Policy                  | بدون قالب، Outbox failed میماند         | محصول + حقوقی              | اعلان عملیاتی Blocked                      | BLOCKED PRODUCT       |
| D-12 | Observability Production                             | آستانهها، Dashboard، On-call، Retention        | پایش/Incident                          | Prometheus/Grafana/Cloud                           | counters فعلی + runbook + alert mapping                  | readiness صادقانه blocked               | DevOps + امنیت             | Production monitoring Not Verified         | NOT VERIFIED          |
| D-13 | Staging/Production approval                          | مجوز اجرای Migration و بار واقعی               | Release                                | staging→canary→prod                                | ابتدا staging با همین evidence script                    | اجرا روی داده واقعی ممنوع               | مالک انتشار                | Production Readiness Blocked               | BLOCKED PROCESS       |
| D-14 | Medication Review / Real-time / Voice / Subscription | آیا Sprint بعدی وارد Scope شود                 | توسعه آینده                            | Service Type جدید/Transport جدید                   | روی Core فعلی، بدون بازنویسی                             | خارج از Scope فعلی                      | مالک محصول                 | بدون اثر بر انتشار فعلی                    | OUT OF SCOPE          |

## نیازمند تصمیم شما

D-03, D-04, D-05, D-08, D-09, D-10, D-11, D-14 (محصول/حقوقی/مالی) و D-13 (مجوز انتشار) نیازمند تصمیم رسمی شما/تیم ذیصلاحاند. D-01, D-02, D-07, D-12 نیازمند سرویس/زیرساخت خارجی یا تیم فنیاند، نه تصمیممحصول بهتنهایی. D-06 صرفاً Scope آینده است.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

| ID                   | Status after independent engineering  | Owner decision still required                              |
| -------------------- | ------------------------------------- | ---------------------------------------------------------- |
| D-10 Health Record   | `TECHNICALLY ENFORCED / OUT OF SCOPE` | Any future authorization remains **BLOCKED PRODUCT/LEGAL** |
| D-14 Future Features | `TECHNICALLY ENFORCED / DEFAULT-DENY` | Any future rollback remains **BLOCKED PRODUCT**            |
| D-01/D-02            | `BLOCKED EXTERNAL`                    | Gateway/PSP, credentials, signed callback                  |
| D-03                 | `BLOCKED PRODUCT`                     | Pricing/currency/commission/tax/rounding                   |
| D-04                 | `BLOCKED PRODUCT`                     | SLA values                                                 |
| D-05                 | `BLOCKED PRODUCT`                     | Refund policy                                              |
| D-06                 | `BLOCKED PRODUCT`                     | Settlement model A/B — agent must not choose               |
| D-07                 | `BLOCKED EXTERNAL`                    | Scanner vendor                                             |
| D-08/D-09            | `BLOCKED PRODUCT/LEGAL`               | Safety/referral text and consent legal config              |
| D-11                 | `BLOCKED PRODUCT`                     | Notification templates/locale                              |
| D-12                 | `BLOCKED EXTERNAL`                    | Monitoring stack, thresholds, on-call                      |
| D-13                 | `BLOCKED EXTERNAL`                    | Staging/Production authorization                           |

Safe Default remains fail-closed for every unresolved item. No item was deleted
and no `product_approved` / `legal_approved` value was written by application code.

## Consultation Commerce Freeze Addendum (2026-11-07) — ADDITIVE, existing rows untouched

Status: **NOT READY**. The owner supplied a frozen Business & Feature document for
the consultation section. Only engineering work was executed on `YARA_BACKEND`;
APP/PANEL are deferred. No previous decision row, test, migration or 501 route
was deleted, rewritten or weakened. `IRR` (rial) is the currency; `1 Toman = 10 IRR`.

| ID        | Status after this addendum                           | Owner decision still required                             |
| --------- | ---------------------------------------------------- | --------------------------------------------------------- |
| D-01/D-02 | `BLOCKED EXTERNAL`                                   | PSP, signed callback, sandbox, secure credential delivery |
| D-03      | `OWNER_FROZEN / VERSIONED POLICY`                    | Final price/split sign-off with the sales team            |
| D-04      | `BLOCKED PRODUCT`                                    | Numeric SLA values                                        |
| D-05      | `ENGINEERING READY / automatic=false default`        | Final refund automation policy                            |
| D-06      | `IMPLEMENTED / 14-day manual / 100k Toman reserve`   | Confirm the owner chose this model (C-02)                 |
| D-07      | `BLOCKED EXTERNAL`                                   | Scanner vendor                                            |
| D-08/D-09 | `BOUNDARY ONLY / legal text null`                    | Legal approval of safety/consent wording                  |
| D-10      | `TECHNICALLY ENFORCED / OUT OF SCOPE` (unchanged)    | Any future access remains blocked                         |
| D-11      | `BLOCKED PRODUCT`                                    | Templates/locale                                          |
| D-12      | `INTERNAL OPS CENTRE IMPLEMENTED / stack still open` | Stack, thresholds, on-call                                |
| D-13      | `NOT AUTHORIZED`                                     | Staging/Production approval                               |
| D-14      | `OLD 501 ROUTES PRESERVED + NEW Pro ENDPOINTS`       | Confirm convergence of the two layers (C-01)              |

New decisions introduced by the freeze: Free Trial (2 lifetime, non-monetary),
Pro 8/15/20, user wallet with four separated balances, provider wallet and
14-day manual settlement, versioned admin-editable policies with snapshots,
case-bound medical-file viewer grants, YARA-owned operations centre. Pro prices,
duration, doctor fee, legal texts, PSP, scanner and monitoring stack remain
`null` / inactive / fail-closed. Full lists:
`docs/CONSULTATION_COMMERCE_OPEN_DECISIONS_FA.md` and
`docs/CONSULTATION_FREEZE_CONFLICT_MATRIX_FA.md`.

## Final Owner Resolution (2026-11-07) — option A on every conflict

The owner chose option A for every conflict/gap/ambiguity and authorised a
one-shot backend push. D-14 is now `CONVERGED / PRO ACTIVE`: legacy 501 routes
were replaced with real endpoints behind `SubscriptionGatewayService`, and the
13 boundary tests were upgraded (not weakened) to positive/negative/cross-patient
/idempotency assertions. D-06, D-05, D-03 and D-04 records remain additive;
`PricingConfig` now carries explicit provider/platform share columns and one
canonical pricing source. Pro prices, doctor fee, legal texts, PSP, scanner,
monitoring stack and Staging/Production approval remain `null` / inactive /
`BLOCKED_EXTERNAL_*` and are admin-configurable; none was invented.
Verdict: `READY FOR FRONTEND DEVELOPMENT`, `NOT READY FOR PRODUCTION`.
