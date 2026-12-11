import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1799900002037: AI Voice Call Notification & Companion Escalation Foundation.
 * Adds `ai_voice_call` channel to notification schema and creates `notification.ai_voice_call_logs`
 * to track AI voice call sessions, transcripts, and status for treatment management escalations.
 */
export class AiVoiceCallNotificationFoundation1799900002037
  implements MigrationInterface
{
  name = 'AiVoiceCallNotificationFoundation1799900002037';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // 1. Add 'ai_voice_call' to notification_channel enum if not already present
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_channel_enum') THEN
          ALTER TYPE notification_channel_enum ADD VALUE IF NOT EXISTS 'ai_voice_call';
        END IF;
      END
      $$;
    `);

    // 2. Create ai_voice_call_status_enum
    await q.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ai_voice_call_status_enum') THEN
          CREATE TYPE ai_voice_call_status_enum AS ENUM (
            'queued',
            'initiated',
            'ringing',
            'in_progress',
            'completed',
            'busy',
            'no_answer',
            'failed',
            'cancelled'
          );
        END IF;
      END
      $$;
    `);

    // 3. Create ai_voice_call_logs table
    await q.query(`
      CREATE TABLE IF NOT EXISTS notification.ai_voice_call_logs (
        id uuid PRIMARY KEY DEFAULT public.uuid_generate_v4(),
        notification_id uuid REFERENCES notification.notifications(notification_id) ON DELETE SET NULL,
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        patient_id uuid REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE,
        phone_number varchar(30) NOT NULL,
        call_status ai_voice_call_status_enum NOT NULL DEFAULT 'queued',
        call_sid varchar(120),
        prompt_template varchar(100),
        dialogue_context jsonb,
        call_duration_seconds int NOT NULL DEFAULT 0,
        recording_url text,
        transcript text,
        analysis_summary text,
        patient_escalation_reason varchar(150),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    // 4. Create indexes
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_ai_voice_call_logs_user
      ON notification.ai_voice_call_logs (user_id);
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_ai_voice_call_logs_patient
      ON notification.ai_voice_call_logs (patient_id);
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_ai_voice_call_logs_notification
      ON notification.ai_voice_call_logs (notification_id);
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_ai_voice_call_logs_status_created
      ON notification.ai_voice_call_logs (call_status, created_at DESC);
    `);

    // 5. Grant permissions to yara_runtime if role exists
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE notification.ai_voice_call_logs TO yara_runtime;
        END IF;
      END
      $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS notification.ai_voice_call_logs CASCADE;`);
    await q.query(`DROP TYPE IF EXISTS ai_voice_call_status_enum CASCADE;`);
  }
}
