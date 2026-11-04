import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * G-05 — CareTask entity (independent of Reminder Occurrence).
 *
 * Creates the `care_tasks` table for caregiver-assigned patient tasks.
 * A CareTask is a caregiving action (e.g. "measure blood pressure",
 * "verify medication intake", "accompany to appointment") that may or
 * may not be linked to a Reminder Occurrence.
 *
 * Columns:
 *   id                      — PK uuid
 *   patient_id              — FK → user_profiles.patients (Subject)
 *   created_by_user_id      — FK → auth.users (creator, typically caregiver)
 *   assigned_to_user_id     — FK → auth.users (caregiver responsible)
 *   title                   — short task title
 *   description             — optional detail
 *   task_type               — e.g. 'measurement', 'medication', 'activity', 'general'
 *   status                  — pending | accepted | in_progress | completed | cancelled | expired
 *   priority                — low | normal | high | urgent
 *   due_at                  — optional due timestamp
 *   completed_at            — set when status = completed
 *   completed_by_user_id    — who marked it completed
 *   related_treatment_id    — optional FK to treatment/plan context
 *   related_occurrence_id   — optional FK to reminder_occurrences
 *   patient_confirmation_required — boolean
 *   patient_confirmation_status — none | requested | confirmed | rejected
 *   created_at / updated_at — audit timestamps
 *
 * Indexes:
 *   patient_id + status     — "my open tasks" (patient view)
 *   assigned_to_user_id + status — "tasks assigned to me" (caregiver view)
 *   related_occurrence_id   — link to reminder occurrence
 */
export class CreateCareTasks1799200000002 implements MigrationInterface {
  name = 'CreateCareTasks1799200000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN CREATE TYPE care_task_status AS ENUM (
        'pending', 'accepted', 'in_progress', 'completed', 'cancelled', 'expired'
      ); EXCEPTION WHEN duplicate_object THEN NULL; END $$
    `);

    await queryRunner.query(`
      DO $$ BEGIN CREATE TYPE care_task_priority AS ENUM (
        'low', 'normal', 'high', 'urgent'
      ); EXCEPTION WHEN duplicate_object THEN NULL; END $$
    `);

    await queryRunner.query(`
      DO $$ BEGIN CREATE TYPE care_task_type AS ENUM (
        'measurement', 'medication', 'activity', 'symptom', 'general'
      ); EXCEPTION WHEN duplicate_object THEN NULL; END $$
    `);

    await queryRunner.query(`
      DO $$ BEGIN CREATE TYPE care_task_confirmation_status AS ENUM (
        'none', 'requested', 'confirmed', 'rejected'
      ); EXCEPTION WHEN duplicate_object THEN NULL; END $$
    `);

    await queryRunner.query(`
      CREATE TABLE "care_tasks" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "patient_id" uuid NOT NULL,
        "created_by_user_id" uuid NOT NULL,
        "assigned_to_user_id" uuid NOT NULL,
        "title" varchar(200) NOT NULL,
        "description" text,
        "task_type" care_task_type NOT NULL DEFAULT 'general',
        "status" care_task_status NOT NULL DEFAULT 'pending',
        "priority" care_task_priority NOT NULL DEFAULT 'normal',
        "due_at" timestamptz,
        "completed_at" timestamptz,
        "completed_by_user_id" uuid,
        "related_treatment_id" uuid,
        "related_occurrence_id" uuid,
        "patient_confirmation_required" boolean NOT NULL DEFAULT false,
        "patient_confirmation_status" care_task_confirmation_status NOT NULL DEFAULT 'none',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_care_tasks_patient" FOREIGN KEY ("patient_id")
          REFERENCES "user_profiles"."patients"("patient_id") ON DELETE CASCADE,
        CONSTRAINT "FK_care_tasks_created_by" FOREIGN KEY ("created_by_user_id")
          REFERENCES "auth"."users"("user_id") ON DELETE CASCADE,
        CONSTRAINT "FK_care_tasks_assigned_to" FOREIGN KEY ("assigned_to_user_id")
          REFERENCES "auth"."users"("user_id") ON DELETE CASCADE,
        CONSTRAINT "FK_care_tasks_completed_by" FOREIGN KEY ("completed_by_user_id")
          REFERENCES "auth"."users"("user_id") ON DELETE SET NULL,
        CONSTRAINT "FK_care_tasks_occurrence" FOREIGN KEY ("related_occurrence_id")
          REFERENCES "reminder"."reminder_occurrences"("occurrence_id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IX_care_tasks_patient_status"
        ON "care_tasks" ("patient_id", "status")
    `);

    await queryRunner.query(`
      CREATE INDEX "IX_care_tasks_assigned_status"
        ON "care_tasks" ("assigned_to_user_id", "status")
    `);

    await queryRunner.query(`
      CREATE INDEX "IX_care_tasks_occurrence"
        ON "care_tasks" ("related_occurrence_id")
        WHERE "related_occurrence_id" IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX "IX_care_tasks_due_at"
        ON "care_tasks" ("due_at")
        WHERE "due_at" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IX_care_tasks_due_at"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IX_care_tasks_occurrence"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IX_care_tasks_assigned_status"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IX_care_tasks_patient_status"
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS "care_tasks"
    `);
    await queryRunner.query(`
      DROP TYPE IF EXISTS "care_task_confirmation_status"
    `);
    await queryRunner.query(`
      DROP TYPE IF EXISTS "care_task_type"
    `);
    await queryRunner.query(`
      DROP TYPE IF EXISTS "care_task_priority"
    `);
    await queryRunner.query(`
      DROP TYPE IF EXISTS "care_task_status"
    `);
  }
}
