# پوشش audit و محدودیت آن

**تاریخ:** ۲۰۲۶-۱۱-۰۳ · **وضعیت کلی: `OPEN`**

| ناحیه | شواهد محدود موجود | باقی‌مانده |
|---|---|---|
| Connection/legacy lifecycle و consent | تست خطای audit یا projection، rollback تغییر رابطه و عدم مصرف request؛ consent grant/withdraw در transaction | همه routeها/denialها، correlation و دسترسی به log. |
| intake/adherence | ثبت intake، projection، key و audit در transaction؛ fault روی projection/audit rollback می‌کند | کل مسیرهای دارو، read و denial و ledger/inventory مجاور. |
| measurement plan | plan + reminder + occurrences + key + audit یک transaction؛ خطای audit rollback شد | سایر planها و mutationها. |
| inventory event | event + stock + reminder + audit؛ fault audit تمام side effectهای سناریوی آزمایشی را rollback می‌کند | upsert/settings، گزارش deny و همه side effectهای دیگر. |
| CareTask | actionهای create/list/view/update/assign/complete/cancel/confirmation؛ تست mutation/rollback | audit denial و همه مسیرها/نقش‌ها کامل نیستند. |
| گزارش‌های جدید | `care_report.viewed` در transaction همراه read؛ denial مجزا برای بخشی از خطاها؛ race revoke آزمایشی | تمام گزارش‌های legacy و audit کامل denial. |
| notification | attempt و status سیستم ارسال ثبت می‌شوند | اینها به‌تنهایی audit امنیتی کامل برای همه dispatch/revoke/failure نیستند. |

الگوی موردنیاز برای حساس‌ها: actor احراز‌شده، subject، نوع/شناسه resource، action/outcome، reason محدود، زمان و correlation، بدون متن آزاد/PHI غیرضروری؛ success باید با اثر DB اتمیک باشد و denial پس از rollback جدا و قابل اتکا ثبت شود. پوشش و صحت همه فیلدها در تمام مسیرها ثابت نشده است. نگهداری، حذف، دسترسی اپراتور، تغییرناپذیری، حفاظت و پایش audit policy مستقل مصوب ندارند؛ هیچ دورهٔ نگهداری ساختگی تعیین نشده است.

`JwtAccessStrategy` کاربر suspended را پیش از domain با 401 رد می‌کند. در suite doctor messaging انتظار قبلی 404 و دو رکورد denial domain است؛ اولین assertion فعلاً شکست می‌خورد، بنابراین ثبت دو denial نیز تأیید نشده است. تغییر assertion یا دورزدن JWT برای سبزکردن، انجام نشد.
