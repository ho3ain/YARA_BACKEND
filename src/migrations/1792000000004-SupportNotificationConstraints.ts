import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-044 — support notification constraints + the six seeded templates.
 *
 * 1. The patient-or-system CHECK gains SUPPORT (support notifications target
 *    staff/customers — there is no patient subject). The comparison is
 *    text-based ("type"::text IN ...) so a transaction that re-adds the enum
 *    value (down/up cycles) can re-create the CHECK without the PG
 *    "unsafe use of new enum value" restriction.
 * 2. The canonical at-most-once index the Notification entity has always
 *    documented ("a unique index on this column (when present)") becomes
 *    REAL: partial unique on idempotency_key. The creator's SELECT-skip
 *    alone cannot stop a concurrent double-insert; with the index, the
 *    loser of the race hits 23505 and is treated as already-created.
 * 3. Six support templates seeded through the EXISTING catalog
 *    (notification.notification_templates — the localization surface).
 *    Channels are in_app ONLY: the email/push/sms providers are stubs in
 *    this codebase — claiming delivery through them would be fake
 *    capability (OPS-004 #10 truthfulness).
 */
export class SupportNotificationConstraints1792000000004 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE notification.notifications
        DROP CONSTRAINT IF EXISTS "CHK_notification_patient_or_system";
    `);
    await queryRunner.query(`
      ALTER TABLE notification.notifications
        ADD CONSTRAINT "CHK_notification_patient_or_system"
        CHECK (
          "patient_id" IS NOT NULL
          OR "type"::text IN ('SYSTEM', 'MARKETING', 'SUPPORT')
        );
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_notification_idempotency_key"
        ON notification.notifications (idempotency_key)
        WHERE idempotency_key IS NOT NULL;
    `);

    await queryRunner.query(`
      INSERT INTO notification.notification_templates (name, subject, body_template, channels)
      VALUES
        ('support.ticket.created',
         'تیکت پشتیبانی جدید',
         'تیکت «{{subject}}» در دسته شما ثبت شد.',
         '{in_app}'),
        ('support.ticket.assigned',
         'تیکت به شما ارجاع شد',
         'تیکت «{{subject}}» برای پیگیری به شما ارجاع شد.',
         '{in_app}'),
        ('support.customer_reply',
         'پاسخ جدید مشتری',
         'مشتری روی تیکتی که پیگیری می‌کردید پاسخ جدیدی ثبت کرد.',
         '{in_app}'),
        ('support.ticket.escalated',
         'تیکت تشدید (Escalate) شد',
         'تیکتی توسط کارشناس تشدید شده و به بررسی سرپرست نیاز دارد.',
         '{in_app}'),
        ('support.ticket.resolved',
         'تیکت شما حل شد',
         'تیکت «{{subject}}» با موفقیت حل شد. اگر مشکل ادامه دارد، تیکت را دوباره باز کنید.',
         '{in_app}'),
        ('support.ticket.reopened',
         'تیکت دوباره باز شد',
         'تیکت «{{subject}}» توسط مشتری دوباره باز شد و به پیگیری نیاز دارد.',
         '{in_app}')
      ON CONFLICT (name) DO NOTHING;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM notification.notification_templates
      WHERE name IN (
        'support.ticket.created',
        'support.ticket.assigned',
        'support.customer_reply',
        'support.ticket.escalated',
        'support.ticket.resolved',
        'support.ticket.reopened'
      );
    `);
    await queryRunner.query(
      `DROP INDEX IF EXISTS notification."UQ_notification_idempotency_key";`,
    );
    await queryRunner.query(`
      ALTER TABLE notification.notifications
        DROP CONSTRAINT IF EXISTS "CHK_notification_patient_or_system";
    `);
    await queryRunner.query(`
      ALTER TABLE notification.notifications
        ADD CONSTRAINT "CHK_notification_patient_or_system"
        CHECK (
          "patient_id" IS NOT NULL
          OR "type"::text IN ('SYSTEM', 'MARKETING')
        );
    `);
  }
}
