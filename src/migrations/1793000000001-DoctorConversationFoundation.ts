import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-082 — doctor↔patient messaging on the ONE conversation/message model.
 *
 * NO new tables, NO parallel model: the SAME communication.chat_conversations
 * / chat_messages rows carry the doctor-patient thread, discriminated by the
 * conversation `type` vocabulary which this migration WIDENS additively:
 *   'support_ticket'          (existing — untouched semantics)
 *   'doctor_patient'          (new)
 * and the message author_role vocabulary gains 'DOCTOR' next to the
 * existing CUSTOMER/AGENT/SYSTEM (a doctor is never an AGENT — the author
 * identity is server-derived from the authenticated actor, never a claim).
 *
 * Also seeds, ADDITIVELY:
 *   - the doctor workspace messaging permissions
 *     (doctor.conversation.read / doctor.conversation.send → role doctor;
 *     PermissionGuard resolves grants PER REQUEST — suspension/revocation
 *     applies to the next call);
 *   - the two in-app notification templates (truthful delivery only — the
 *     email/push/sms providers in this codebase are stubs, and the doctor
 *     thread never routes through them, exactly like Support).
 */
export const DOCTOR_MESSAGING_PERMISSIONS: Array<[string, string]> = [
  [
    'doctor.conversation.read',
    "Read the doctor's OWN doctor-patient conversation threads (relationship-scoped)",
  ],
  [
    'doctor.conversation.send',
    "Send messages in the doctor's OWN doctor-patient conversation threads (relationship-scoped)",
  ],
];

export class DoctorConversationFoundation1793000000001 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1) widen the conversation type vocabulary (additive swap)
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         DROP CONSTRAINT IF EXISTS "CHK_support_conversation_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         ADD CONSTRAINT "CHK_support_conversation_type"
         CHECK ("type" IN ('support_ticket', 'doctor_patient'))`,
    );

    // 2) widen the message author_role vocabulary (+DOCTOR)
    await queryRunner.query(
      `ALTER TABLE communication.chat_messages
         DROP CONSTRAINT IF EXISTS "CHK_support_message_author_role"`,
    );
    await queryRunner.query(
      `ALTER TABLE communication.chat_messages
         ADD CONSTRAINT "CHK_support_message_author_role"
         CHECK ("author_role" IN ('CUSTOMER', 'AGENT', 'SYSTEM', 'DOCTOR'))`,
    );

    // 3) doctor messaging permissions (same additive shape as OPS-081)
    for (const [code, description] of DOCTOR_MESSAGING_PERMISSIONS) {
      await queryRunner.query(
        `INSERT INTO auth.permissions (code, description)
         VALUES ($1, $2)
         ON CONFLICT (code) DO NOTHING`,
        [code, description],
      );
    }
    await queryRunner.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'doctor', permission_id FROM auth.permissions
       WHERE code IN ($1, $2)
       ON CONFLICT (role, permission_id) DO NOTHING`,
      DOCTOR_MESSAGING_PERMISSIONS.map(([code]) => code),
    );

    // 4) notification templates — in-app ONLY (truthful delivery)
    await queryRunner.query(
      `INSERT INTO notification.notification_templates (name, subject, body_template, channels)
       VALUES
         ('doctor.message.from_patient',
          'پیام جدید از بیمار',
          'شما یک پیام جدید در گفتگوی "{{subject}}" دریافت کرده‌اید.',
          ARRAY['in_app']::varchar[]),
         ('doctor.message.from_doctor',
          'پیام جدید از پزشک',
          'پزشک شما یک پیام جدید در گفتگوی "{{subject}}" ارسال کرده است.',
          ARRAY['in_app']::varchar[]),
         ('doctor.thread.created',
          'گفتگوی مراقبت ایجاد شد',
          'یک گفتگوی مراقبت با پزشک شما ایجاد شد: "{{subject}}".',
          ARRAY['in_app']::varchar[])
       ON CONFLICT (name) DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM notification.notification_templates
        WHERE name IN ('doctor.message.from_patient','doctor.message.from_doctor','doctor.thread.created')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.role_permissions
       WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code LIKE 'doctor.conversation.%')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code LIKE 'doctor.conversation.%'`,
    );
    // narrowing again is only legal while NO doctor_patient rows exist —
    // guard so the operator sees an explicit error instead of silent data loss
    const rows = (await queryRunner.query(
      `SELECT COUNT(*)::int AS c FROM communication.chat_conversations WHERE type = 'doctor_patient'`,
    )) as Array<{ c: number }>;
    if ((rows[0]?.c ?? 0) > 0) {
      throw new Error(
        'Cannot revert DoctorConversationFoundation: doctor_patient conversations exist (soft-delete or migrate them first)',
      );
    }
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         DROP CONSTRAINT IF EXISTS "CHK_support_conversation_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         ADD CONSTRAINT "CHK_support_conversation_type"
         CHECK ("type" IN ('support_ticket'))`,
    );
    await queryRunner.query(
      `ALTER TABLE communication.chat_messages
         DROP CONSTRAINT IF EXISTS "CHK_support_message_author_role"`,
    );
    await queryRunner.query(
      `ALTER TABLE communication.chat_messages
         ADD CONSTRAINT "CHK_support_message_author_role"
         CHECK ("author_role" IN ('CUSTOMER', 'AGENT', 'SYSTEM'))`,
    );
  }
}
