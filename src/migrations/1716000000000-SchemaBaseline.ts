/**
 * SchemaBaseline1716000000000 — the real schema baseline (DBMIG-002 closure, OPS-001).
 *
 * PURPOSE
 *   `InitBaseline0000000000001` is a documented no-op placeholder: the dev database
 *   was historically created by `synchronize: true`, so a fresh (non-dev) database
 *   could never run the migration chain — it broke at
 *   `Phase3MedicationUpdates1787596800000` with
 *   `relation "medication.patient_medications" does not exist`.
 *   This migration is the baseline that was promised there: the pre-chain entity
 *   schema, so the whole chain runs to the end on an EMPTY database and dev and
 *   non-dev converge on the same schema.
 *
 * PROVENANCE (how this DDL was derived — reproducible, not hand-written)
 *   1. A probe database was bootstrapped with `BootstrapSchemasAndExtensions`
 *      (17 schemas + uuid-ossp), then filled by TypeORM entity metadata
 *      (`synchronize()`), i.e. exactly what the dev inner loop produces.
 *   2. Every post-Bootstrap chain migration was reverted with its own `down()`
 *      (newest → oldest). 10/12 reverts succeeded untouched; the two failures are
 *      precise evidence of entity↔migration drift and were completed by hand with
 *      the same deltas (see below).
 *   3. The resulting PRE-CHAIN schema was dumped with `pg_dump --schema-only`
 *      and transformed mechanically: `CREATE TABLE` → `CREATE TABLE IF NOT
 *      EXISTS`, `CREATE [UNIQUE] INDEX` → `… IF NOT EXISTS`. Statements stay in
 *      pg_dump order (all tables → all foreign keys → all indexes), which is
 *      dependency-safe. Constraint names are the TypeORM-generated names the
 *      entity metadata produces, which later migrations expect to find
 *      (e.g. `UQ_patient_medications_active`).
 *
 * DOCUMENTED EXCLUSIONS (each one is chain-owned — created by a later migration)
 *   - `medication.medical_conditions` + its PK/index: created by
 *     `Phase3MedicationUpdates1787596800000`. Kept out so that migration's plain
 *     `CREATE TABLE` succeeds on a fresh database.
 *   - `content.content_article_condition → medication.medical_conditions` FK
 *     (`FK_a507ad36b566779f007501a5921`): its target does not exist pre-chain;
 *     the migration chain never re-creates this FK. This is a KNOWN, documented
 *     drift: migration-built environments lack exactly this one FK that
 *     synchronize-built dev environments have (entity metadata still declares the
 *     relation; no single migration can satisfy both).
 *   - `auth.user_devices` and its indexes/FK (Phase 5), connection/idempotency/
 *     consent/device-identity/health-connection tables: all chain-created, none
 *     included here.
 *
 * PRE-CHAIN SHAPES RESTORED (reverts that had to be finished by hand)
 *   - `medication.patient_medications`: without `condition_state/condition_id/
 *     condition_custom`, `medication_id NOT NULL`, with the pre-Phase3 partial
 *     unique index `UQ_patient_medications_active (patient_id, medication_id)
 *     WHERE is_active = true`. `Phase3MedicationUpdates` re-applies all of these
 *     in its `up()`.
 *   - `auth.users`: `email` / `password_hash` NOT NULL (re-nullable by
 *     `AuthRedesign1787596800003`).
 *
 * IDEMPOTENCY / SAFETY
 *   - Tables and indexes are `IF NOT EXISTS`, so this migration is a safe no-op
 *     on a synchronize-built dev database that has never run migrations.
 *   - `down()` is a NO-OP on purpose (same policy as
 *     `BootstrapSchemasAndExtensions1000000000000`): dropping the baseline schema
 *     is data destruction and must never be a side effect of `migration:revert`.
 *   - No data is read, written, or destroyed by this migration.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class SchemaBaseline1716000000000 implements MigrationInterface {
  name = 'SchemaBaseline1716000000000';

  /**
   * The pre-chain entity schema in pg_dump order (tables → FK constraints →
   * indexes). See the file header for provenance and the exact exclusion list.
   */
  private static readonly STATEMENTS: readonly string[] = [

    // ── schema:activity ──

      `CREATE SCHEMA IF NOT EXISTS activity;`,

    // ── schema:audit ──

      `CREATE SCHEMA IF NOT EXISTS audit;`,

    // ── schema:auth ──

      `CREATE SCHEMA IF NOT EXISTS auth;`,

    // ── schema:communication ──

      `CREATE SCHEMA IF NOT EXISTS communication;`,

    // ── schema:content ──

      `CREATE SCHEMA IF NOT EXISTS content;`,

    // ── schema:measurement ──

      `CREATE SCHEMA IF NOT EXISTS measurement;`,

    // ── schema:medication ──

      `CREATE SCHEMA IF NOT EXISTS medication;`,

    // ── schema:notification ──

      `CREATE SCHEMA IF NOT EXISTS notification;`,

    // ── schema:pharmacy ──

      `CREATE SCHEMA IF NOT EXISTS pharmacy;`,

    // ── schema:prescription ──

      `CREATE SCHEMA IF NOT EXISTS prescription;`,

    // ── schema:progress ──

      `CREATE SCHEMA IF NOT EXISTS progress;`,

    // ── schema:reminder ──

      `CREATE SCHEMA IF NOT EXISTS reminder;`,

    // ── schema:routine ──

      `CREATE SCHEMA IF NOT EXISTS routine;`,

    // ── schema:symptom ──

      `CREATE SCHEMA IF NOT EXISTS symptom;`,

    // ── schema:tracking ──

      `CREATE SCHEMA IF NOT EXISTS tracking;`,

    // ── schema:user_profiles ──

      `CREATE SCHEMA IF NOT EXISTS user_profiles;`,

    // ── misc ──

      `CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;`,

      `CREATE TYPE activity.activity_logs_status_enum AS ENUM (
    'done',
    'skipped',
    'missed'
);`,

      `CREATE TYPE activity.activity_plans_frequency_type_enum AS ENUM (
    'daily',
    'every_x_days',
    'weekly_days',
    'x_times_per_day',
    'as_needed'
);`,

      `CREATE TYPE activity.activity_templates_metric_type_enum AS ENUM (
    'completion',
    'duration',
    'count',
    'volume',
    'distance',
    'steps',
    'numeric'
);`,

      `CREATE TYPE measurement.definitions_category_enum AS ENUM (
    'vitals',
    'body',
    'glucose',
    'labs',
    'cardiovascular',
    'lifestyle',
    'custom'
);`,

      `CREATE TYPE measurement.definitions_value_type_enum AS ENUM (
    'single',
    'compound'
);`,

      `CREATE TYPE measurement.plans_frequency_type_enum AS ENUM (
    'daily',
    'every_x_days',
    'specific_weekdays',
    'as_needed'
);`,

      `CREATE TYPE measurement.plans_status_enum AS ENUM (
    'active',
    'paused',
    'archived'
);`,

      `CREATE TYPE measurement.records_source_enum AS ENUM (
    'manual',
    'reminder_confirmed',
    'imported',
    'device'
);`,

      `CREATE TYPE medication.medication_adherence_status_enum AS ENUM (
    'pending',
    'taken',
    'missed',
    'late',
    'skipped'
);`,

      `CREATE TYPE medication.medication_intake_logs_status_enum AS ENUM (
    'TAKEN',
    'MISSED',
    'SKIPPED'
);`,

      `CREATE TYPE notification.notifications_channel_enum AS ENUM (
    'push',
    'sms',
    'email',
    'in_app'
);`,

      `CREATE TYPE notification.notifications_priority_enum AS ENUM (
    'LOW',
    'MEDIUM',
    'HIGH',
    'URGENT'
);`,

      `CREATE TYPE notification.notifications_status_enum AS ENUM (
    'pending',
    'sent',
    'delivered',
    'failed',
    'read',
    'canceled'
);`,

      `CREATE TYPE notification.notifications_type_enum AS ENUM (
    'REMINDER',
    'ESCALATION',
    'SYSTEM',
    'MARKETING'
);`,

      `CREATE TYPE public.drug_interactions_severity_enum AS ENUM (
    'LOW',
    'MODERATE',
    'HIGH'
);`,

      `CREATE TYPE routine.items_item_type_enum AS ENUM (
    'measurement',
    'medication',
    'activity',
    'mental_health',
    'nutrition',
    'custom'
);`,

      `CREATE TYPE routine.items_schedule_type_enum AS ENUM (
    'fixed_time',
    'interval',
    'relative'
);`,

      `CREATE TYPE routine.routines_status_enum AS ENUM (
    'draft',
    'active',
    'paused',
    'archived'
);`,

      `CREATE TYPE symptom.symptom_plans_frequency_type_enum AS ENUM (
    'DAILY',
    'EVERY_X_DAYS',
    'WEEKLY_DAYS',
    'AS_NEEDED'
);`,

      `CREATE TYPE user_profiles.patients_status_enum AS ENUM (
    'active',
    'inactive',
    'suspended'
);`,

    // ── activity ──

      `CREATE TABLE IF NOT EXISTS activity.activity_daily_stats (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid,
    activity_plan_id uuid NOT NULL,
    date date NOT NULL,
    timezone character varying(100) DEFAULT 'UTC'::character varying NOT NULL,
    total_value numeric(14,4) DEFAULT '0'::numeric NOT NULL,
    completion_count integer DEFAULT 0 NOT NULL,
    skipped_count integer DEFAULT 0 NOT NULL,
    missed_count integer DEFAULT 0 NOT NULL,
    expected_count integer DEFAULT 0 NOT NULL,
    completed boolean DEFAULT false NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS activity.activity_logs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    activity_plan_id uuid,
    patient_id uuid,
    recorded_by_user_id uuid,
    profile_id uuid,
    template_id uuid,
    value numeric(14,4),
    unit character varying(50),
    status activity.activity_logs_status_enum DEFAULT 'done'::activity.activity_logs_status_enum NOT NULL,
    logged_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS activity.activity_plans (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid,
    created_by_user_id uuid,
    user_id uuid,
    profile_id uuid,
    template_id uuid,
    custom_name character varying(150),
    frequency_type activity.activity_plans_frequency_type_enum NOT NULL,
    frequency_config jsonb,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS activity.activity_reminder_links (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    activity_plan_id uuid NOT NULL,
    reminder_id uuid NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS activity.activity_templates (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    key character varying(100) NOT NULL,
    name character varying(150) NOT NULL,
    category character varying(100) NOT NULL,
    metric_type activity.activity_templates_metric_type_enum NOT NULL,
    default_unit character varying(50),
    is_system boolean DEFAULT true NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS activity.reminder_interactions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    reminder_id uuid NOT NULL,
    reminder_occurrence_id uuid,
    activity_plan_id uuid NOT NULL,
    patient_id uuid,
    profile_id uuid,
    scheduled_at timestamp with time zone NOT NULL,
    responded_at timestamp with time zone,
    completed boolean DEFAULT false NOT NULL,
    ignored boolean DEFAULT false NOT NULL
);`,

    // ── audit ──

      `CREATE TABLE IF NOT EXISTS audit.medical_audit_log (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    entity_type character varying(100) NOT NULL,
    entity_id uuid NOT NULL,
    action character varying(100) NOT NULL,
    performed_by uuid NOT NULL,
    payload jsonb,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);`,

    // ── auth ──

      `CREATE TABLE IF NOT EXISTS auth.user_sessions (
    device_info text,
    session_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    refresh_token character varying(255) NOT NULL,
    ip_address character varying(45),
    user_agent text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS auth.user_verification_tokens (
    token_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    token character varying(255) NOT NULL,
    purpose character varying(100) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS auth.users (
    user_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    email character varying(255) NOT NULL,
    phone_number character varying(20) NOT NULL,
    password_hash character varying(255),
    salt character varying(255),
    role character varying(50) DEFAULT 'patient'::character varying NOT NULL,
    status character varying(50) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_login timestamp with time zone,
    onboarding_completed boolean DEFAULT false NOT NULL,
    terms_accepted_at timestamp with time zone,
    terms_version character varying(50),
    preferred_language character varying(10)
);`,

    // ── communication ──

      `CREATE TABLE IF NOT EXISTS communication.chat_conversations (
    conversation_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    type character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS communication.chat_messages (
    message_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    content text NOT NULL,
    message_type character varying(50) DEFAULT 'text'::character varying NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone
);`,

      `CREATE TABLE IF NOT EXISTS communication.conversation_participants (
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL
);`,

    // ── content ──

      `CREATE TABLE IF NOT EXISTS content.content_action (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    code character varying(120) NOT NULL,
    kind character varying(40) NOT NULL,
    title character varying(200) NOT NULL,
    description character varying(500),
    target jsonb,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_action_slot (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    action_id uuid NOT NULL,
    "position" character varying(20) NOT NULL,
    sort_order integer DEFAULT 1 NOT NULL,
    display_condition jsonb,
    fallback_action_id uuid,
    required boolean DEFAULT false NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    slug character varying(160) NOT NULL,
    title character varying(300) NOT NULL,
    summary character varying(500) NOT NULL,
    body text NOT NULL,
    cover_url character varying(500),
    reading_minutes integer,
    language character varying(10) DEFAULT 'fa'::character varying NOT NULL,
    content_type character varying(24) DEFAULT 'GUIDE'::character varying NOT NULL,
    behavior_context jsonb,
    seasonal_from timestamp with time zone,
    seasonal_to timestamp with time zone,
    status character varying(24) DEFAULT 'DRAFT'::character varying NOT NULL,
    author_user_id uuid,
    main_topic_id uuid,
    segment_id uuid,
    safety_reviewed_at timestamp with time zone,
    safety_reviewed_by uuid,
    published_at timestamp with time zone,
    scheduled_at timestamp with time zone,
    scheduled_by_user_id uuid,
    archived_at timestamp with time zone,
    revision integer DEFAULT 1 NOT NULL,
    status_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_condition (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    weight double precision DEFAULT '1'::double precision NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    condition_id uuid NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_health_goal (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    weight double precision DEFAULT '1'::double precision NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    health_goal_id uuid NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_journey (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    journey_id uuid NOT NULL,
    sort_order integer DEFAULT 1 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_medication (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    weight double precision DEFAULT '1'::double precision NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    medication_id uuid NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_source (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    kind character varying(24) DEFAULT 'GUIDELINE'::character varying NOT NULL,
    title character varying(400) NOT NULL,
    url character varying(500),
    publisher character varying(200),
    published_on date,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_symptom (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    weight double precision DEFAULT '1'::double precision NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    symptom_id uuid NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_tag (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    weight double precision DEFAULT '1'::double precision NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    tag_id uuid NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_topic (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    weight double precision DEFAULT '1'::double precision NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    topic_id uuid NOT NULL,
    is_primary boolean DEFAULT false NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_article_treatment_stage (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    weight double precision DEFAULT '1'::double precision NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    stage_id uuid NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_audience_rule (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    subject_type character varying(24) DEFAULT 'CONTENT_ARTICLE'::character varying NOT NULL,
    subject_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    effect character varying(16) DEFAULT 'INCLUDE'::character varying NOT NULL,
    reason character varying(500),
    rule jsonb NOT NULL,
    priority integer DEFAULT 100 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    validated_at timestamp with time zone,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_campaign (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    slug character varying(128) NOT NULL,
    name character varying(160) NOT NULL,
    description character varying(1000),
    status character varying(16) DEFAULT 'DRAFT'::character varying NOT NULL,
    placement character varying(24) NOT NULL,
    channel character varying(16) DEFAULT 'IN_APP'::character varying NOT NULL,
    article_id uuid,
    cta_action_id uuid,
    segment_id uuid,
    start_at timestamp with time zone,
    end_at timestamp with time zone,
    timezone character varying(64) DEFAULT 'Asia/Tehran'::character varying NOT NULL,
    impression_cap_per_user_daily integer DEFAULT 1 NOT NULL,
    activated_at timestamp with time zone,
    activated_by_user_id uuid,
    paused_at timestamp with time zone,
    completed_at timestamp with time zone,
    canceled_at timestamp with time zone,
    objective character varying(300),
    status_note text,
    revision integer DEFAULT 1 NOT NULL,
    created_by_user_id uuid,
    scheduled_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_health_goal (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_interaction (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    article_id uuid,
    campaign_id uuid,
    slot_id uuid,
    enrollment_id uuid,
    step_id uuid,
    kind character varying(32) NOT NULL,
    surface character varying(16),
    reason_code character varying(40),
    "position" integer,
    dedupe_key character varying(160),
    count integer DEFAULT 1 NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    last_occurred_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_journey (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    slug character varying(160) NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    language character varying(10) DEFAULT 'fa'::character varying NOT NULL,
    status character varying(16) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_journey_enrollment (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    journey_id uuid NOT NULL,
    user_id uuid NOT NULL,
    patient_id uuid,
    anchor_date date NOT NULL,
    status character varying(16) DEFAULT 'ACTIVE'::character varying NOT NULL,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_journey_progress (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    enrollment_id uuid NOT NULL,
    step_id uuid NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    on_schedule boolean DEFAULT false NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_journey_step (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    journey_id uuid NOT NULL,
    day_offset integer NOT NULL,
    sort_order integer DEFAULT 1 NOT NULL,
    title character varying(200) NOT NULL,
    kind character varying(24) NOT NULL,
    article_id uuid,
    target jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_product (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    article_id uuid NOT NULL,
    slot_id uuid,
    medication_id uuid NOT NULL,
    sort_order integer DEFAULT 1 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_ranking_config (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    scope character varying(16) DEFAULT 'GLOBAL'::character varying NOT NULL,
    scope_value character varying(80),
    weights jsonb,
    diversity_max_per_topic integer DEFAULT 2 NOT NULL,
    max_active_slots integer DEFAULT 3 NOT NULL,
    diversity_max_per_content_type integer DEFAULT 2 NOT NULL,
    seen_cooldown_days integer DEFAULT 3 NOT NULL,
    suppression_days integer DEFAULT 30 NOT NULL,
    recency_half_life_days double precision DEFAULT '14'::double precision NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_segment (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    slug character varying(128) NOT NULL,
    name character varying(160) NOT NULL,
    description character varying(1000),
    rule jsonb NOT NULL,
    purpose character varying(300),
    enabled boolean DEFAULT true NOT NULL,
    validated_at timestamp with time zone,
    last_estimate_count integer,
    last_estimate_breakdown jsonb,
    last_estimate_at timestamp with time zone,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_tag (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    slug character varying(120) NOT NULL,
    name character varying(200) NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_topic (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    slug character varying(120) NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    parent_id uuid,
    is_system boolean DEFAULT false NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_treatment_stage (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(200) NOT NULL,
    sequence integer DEFAULT 0 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_user_preference (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    kind character varying(16) NOT NULL,
    target_type character varying(16) NOT NULL,
    target_id uuid NOT NULL,
    reason_code character varying(40),
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS content.content_user_settings (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    personalization_enabled boolean DEFAULT true NOT NULL,
    per_article_daily_cap integer DEFAULT 3 NOT NULL,
    daily_impression_cap integer DEFAULT 40 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

    // ── measurement ──

      `CREATE TABLE IF NOT EXISTS measurement.definitions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    slug character varying(120) NOT NULL,
    display_name character varying(255) NOT NULL,
    description text,
    category measurement.definitions_category_enum NOT NULL,
    value_type measurement.definitions_value_type_enum NOT NULL,
    default_unit_code character varying(20) NOT NULL,
    allowed_unit_codes text[] NOT NULL,
    supports_goal boolean DEFAULT false NOT NULL,
    supports_reminder boolean DEFAULT true NOT NULL,
    supports_notes boolean DEFAULT true NOT NULL,
    is_popular boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    search_keywords text[],
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS measurement.plans (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    created_by_user_id uuid,
    patient_id uuid,
    owner_user_id uuid,
    recipient_id uuid,
    measurement_definition_id uuid NOT NULL,
    frequency_type measurement.plans_frequency_type_enum NOT NULL,
    every_x_days integer,
    week_days integer[],
    times_of_day character varying[],
    selected_unit_code character varying(20) NOT NULL,
    target_config jsonb,
    reminder_enabled boolean DEFAULT true NOT NULL,
    status measurement.plans_status_enum DEFAULT 'active'::measurement.plans_status_enum NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS measurement.recipients (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid,
    owner_user_id uuid,
    nickname character varying(255) NOT NULL,
    avatar_url character varying(500),
    is_self boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS measurement.record_components (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    measurement_record_id uuid NOT NULL,
    component_key character varying(50) NOT NULL,
    value numeric(14,6) NOT NULL,
    normalized_value numeric(14,6) NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS measurement.records (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    measurement_plan_id uuid,
    measurement_definition_id uuid NOT NULL,
    patient_id uuid,
    recorded_by_user_id uuid,
    owner_user_id uuid,
    recipient_id uuid,
    recorded_at timestamp with time zone NOT NULL,
    source measurement.records_source_enum NOT NULL,
    entered_unit_code character varying(20) NOT NULL,
    normalized_unit_code character varying(20) NOT NULL,
    note text,
    legacy_source character varying(50),
    legacy_source_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS measurement.units (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(120) NOT NULL,
    symbol character varying(20) NOT NULL,
    conversion_meta jsonb
);`,

    // ── medication ──

      `CREATE TABLE IF NOT EXISTS medication.medication_adherence (
    adherence_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_medication_id uuid NOT NULL,
    medication_plan_id uuid NOT NULL,
    expected_at timestamp with time zone NOT NULL,
    taken_at timestamp with time zone,
    status medication.medication_adherence_status_enum NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS medication.medication_catalog (
    medication_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(255) NOT NULL,
    generic_name character varying(255),
    strength character varying(100),
    form character varying(100),
    category_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS medication.medication_categories (
    category_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(150) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS medication.medication_intake_logs (
    log_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_medication_id uuid NOT NULL,
    medication_plan_id uuid,
    taken_at timestamp with time zone,
    expected_at timestamp with time zone NOT NULL,
    scheduled_time timestamp with time zone,
    status medication.medication_intake_logs_status_enum NOT NULL,
    dose_taken double precision,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS medication.medication_inventory (
    inventory_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_medication_id uuid NOT NULL,
    initial_count integer NOT NULL,
    remaining_count integer DEFAULT 0 NOT NULL,
    refill_threshold integer DEFAULT 5 NOT NULL,
    depletion_estimated_at timestamp with time zone,
    last_updated_count timestamp with time zone,
    last_taken_at timestamp with time zone,
    refill_in_progress boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_medication_inventory_initial_positive" CHECK ((initial_count >= 1)),
    CONSTRAINT "CHK_medication_inventory_remaining_range" CHECK (((remaining_count >= 0) AND (remaining_count <= initial_count))),
    CONSTRAINT "CHK_medication_inventory_threshold_range" CHECK (((refill_threshold >= 0) AND (refill_threshold <= initial_count)))
);`,

      `CREATE TABLE IF NOT EXISTS medication.medication_plans (
    plan_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_medication_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date,
    plan_type character varying(50) NOT NULL,
    frequency_count integer,
    frequency_unit character varying(50),
    specific_days character varying(3)[],
    time_of_day time without time zone[],
    cycle_on_days integer,
    cycle_off_days integer,
    condition character varying(100),
    quantity_per_dose character varying(50),
    expected_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_medication_plan_cycle_off_days" CHECK (((cycle_off_days IS NULL) OR (cycle_off_days > 0))),
    CONSTRAINT "CHK_medication_plan_cycle_on_days" CHECK (((cycle_on_days IS NULL) OR (cycle_on_days > 0)))
);`,

      `CREATE TABLE IF NOT EXISTS medication.medication_streak (
    streak_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_medication_id uuid NOT NULL,
    current_streak integer DEFAULT 0 NOT NULL,
    longest_streak integer DEFAULT 0 NOT NULL,
    last_taken_date date,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS medication.medications (
    medication_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(255) NOT NULL,
    generic_name character varying(255),
    description text,
    brand_name character varying(255),
    manufacturer character varying(255),
    dosage_form character varying(100),
    strength character varying(100),
    image_url character varying(255),
    warnings text[],
    category character varying(100),
    category_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS medication.patient_medications (
    patient_medication_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid NOT NULL,
    medication_id uuid NOT NULL,
    custom_name character varying(255),
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

    // ── notification ──

      `CREATE TABLE IF NOT EXISTS notification.notification_attempts (
    attempt_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    notification_id uuid NOT NULL,
    attempt_number integer DEFAULT 1 NOT NULL,
    channel character varying(32) NOT NULL,
    provider character varying(64) NOT NULL,
    status character varying(32) NOT NULL,
    claim_token uuid,
    claimed_at timestamp with time zone,
    claim_expires_at timestamp with time zone,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    latency_ms integer DEFAULT 0 NOT NULL,
    error_message text,
    error_code character varying(64),
    idempotency_key character varying(200),
    provider_response jsonb,
    user_id uuid NOT NULL,
    patient_id uuid,
    reminder_id uuid,
    reminder_occurrence_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_notification_attempt_attempt_positive" CHECK ((attempt_number >= 1)),
    CONSTRAINT "CHK_notification_attempt_latency_nonneg" CHECK ((latency_ms >= 0)),
    CONSTRAINT "CHK_notification_attempt_status" CHECK (((status)::text = ANY ((ARRAY['CLAIMED'::character varying, 'PROCESSING'::character varying, 'PROVIDER_ACCEPTED'::character varying, 'DELIVERED'::character varying, 'REJECTED'::character varying, 'FAILED'::character varying, 'DEAD_LETTERED'::character varying])::text[])))
);`,

      `CREATE TABLE IF NOT EXISTS notification.notification_preferences (
    preference_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    email_enabled boolean DEFAULT true NOT NULL,
    push_enabled boolean DEFAULT true NOT NULL,
    sms_enabled boolean DEFAULT false NOT NULL,
    in_app_enabled boolean DEFAULT true NOT NULL,
    last_reconciled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS notification.notification_templates (
    template_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(100) NOT NULL,
    subject character varying(255) NOT NULL,
    body_template text NOT NULL,
    channels character varying[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS notification.notifications (
    notification_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    patient_id uuid,
    template_id uuid,
    custom_subject character varying(255),
    custom_body text,
    channel notification.notifications_channel_enum NOT NULL,
    status notification.notifications_status_enum DEFAULT 'pending'::notification.notifications_status_enum NOT NULL,
    priority notification.notifications_priority_enum DEFAULT 'MEDIUM'::notification.notifications_priority_enum NOT NULL,
    type notification.notifications_type_enum DEFAULT 'SYSTEM'::notification.notifications_type_enum NOT NULL,
    metadata jsonb,
    sent_at timestamp with time zone,
    delivered_at timestamp with time zone,
    read_at timestamp with time zone,
    reminder_id uuid,
    reminder_occurrence_id uuid,
    medication_plan_id uuid,
    patient_medication_id uuid,
    symptom_plan_id uuid,
    activity_plan_id uuid,
    measurement_plan_id uuid,
    retry_count integer DEFAULT 0 NOT NULL,
    idempotency_key character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_notification_patient_or_system" CHECK (((patient_id IS NOT NULL) OR (type = ANY (ARRAY['SYSTEM'::notification.notifications_type_enum, 'MARKETING'::notification.notifications_type_enum]))))
);`,

    // ── pharmacy ──

      `CREATE TABLE IF NOT EXISTS pharmacy.pharmacies (
    pharmacy_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    owner_pharmacist_id uuid NOT NULL,
    owner_id uuid,
    name character varying(255) NOT NULL,
    address text,
    phone_number character varying(20),
    email character varying(255),
    latitude numeric(9,6),
    longitude numeric(9,6),
    license_number character varying(100) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS pharmacy.pharmacy_branches (
    branch_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    pharmacy_id uuid NOT NULL,
    branch_name character varying(255) NOT NULL,
    address text,
    phone_number character varying(20),
    latitude numeric(9,6),
    longitude numeric(9,6),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS pharmacy.pharmacy_inventory (
    pharmacy_inventory_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    pharmacy_id uuid NOT NULL,
    branch_id uuid,
    medication_id uuid NOT NULL,
    total_stock integer DEFAULT 0 NOT NULL,
    reserved_stock integer DEFAULT 0 NOT NULL,
    dispensed_stock integer DEFAULT 0 NOT NULL,
    expiration_date date,
    batch_number character varying(100),
    low_stock_threshold integer DEFAULT 10 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_pharmacy_inventory_dispensed_le_total" CHECK ((dispensed_stock <= total_stock)),
    CONSTRAINT "CHK_pharmacy_inventory_dispensed_nonneg" CHECK ((dispensed_stock >= 0)),
    CONSTRAINT "CHK_pharmacy_inventory_reserved_le_total" CHECK ((reserved_stock <= total_stock)),
    CONSTRAINT "CHK_pharmacy_inventory_reserved_nonneg" CHECK ((reserved_stock >= 0)),
    CONSTRAINT "CHK_pharmacy_inventory_threshold_nonneg" CHECK ((low_stock_threshold >= 0)),
    CONSTRAINT "CHK_pharmacy_inventory_total_nonneg" CHECK ((total_stock >= 0))
);`,

      `CREATE TABLE IF NOT EXISTS pharmacy.refill_requests (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid NOT NULL,
    patient_medication_id uuid NOT NULL,
    pharmacy_id uuid,
    status character varying(16) DEFAULT 'PENDING'::character varying NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

    // ── prescription ──

      `CREATE TABLE IF NOT EXISTS prescription.prescription_items (
    prescription_item_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    prescription_id uuid NOT NULL,
    medication_id uuid NOT NULL,
    custom_name character varying(255),
    quantity integer NOT NULL,
    dosage character varying(100),
    duration character varying(100),
    instructions text,
    is_filled boolean DEFAULT false NOT NULL,
    filled_quantity integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_prescription_item_filled_le_quantity" CHECK ((filled_quantity <= quantity)),
    CONSTRAINT "CHK_prescription_item_filled_nonneg" CHECK ((filled_quantity >= 0)),
    CONSTRAINT "CHK_prescription_item_is_filled_consistent" CHECK (((is_filled = false) OR (filled_quantity = quantity))),
    CONSTRAINT "CHK_prescription_item_quantity_positive" CHECK ((quantity > 0))
);`,

      `CREATE TABLE IF NOT EXISTS prescription.prescriptions (
    prescription_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    pharmacy_id uuid NOT NULL,
    pharmacist_id uuid,
    patient_id uuid NOT NULL,
    doctor_name character varying(200),
    doctor_license character varying(100),
    prescription_date date NOT NULL,
    notes text,
    status character varying(50) DEFAULT 'PENDING'::character varying NOT NULL,
    refill_request_id uuid,
    idempotency_key character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_prescription_status_valid" CHECK (((status)::text = ANY ((ARRAY['PENDING'::character varying, 'ACCEPTED'::character varying, 'REJECTED'::character varying, 'CONVERTED'::character varying, 'CANCELLED'::character varying, 'EXPIRED'::character varying, 'FILLED'::character varying])::text[])))
);`,

    // ── progress ──

      `CREATE TABLE IF NOT EXISTS progress.pdf_export_jobs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    requested_by uuid NOT NULL,
    patient_id uuid NOT NULL,
    month_key character varying(7) NOT NULL,
    period_label character varying(40),
    recipient_mask character varying(320) NOT NULL,
    timezone character varying(100) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    provider_message_id character varying(255),
    pdf_bytes integer,
    event_count integer,
    error_message text,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS progress.share_access_logs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    share_code_id uuid,
    actor_user_id uuid,
    outcome character varying(40) NOT NULL,
    ip_hash character varying(64),
    failed_attempts integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS progress.view_configs (
    user_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    hidden_sections jsonb DEFAULT '[]'::jsonb NOT NULL,
    section_order jsonb DEFAULT '[]'::jsonb NOT NULL,
    view_mode character varying(20) DEFAULT 'list'::character varying NOT NULL,
    time_range character varying(20) DEFAULT 'last_30_days'::character varying NOT NULL,
    custom_from date,
    custom_to date,
    section_settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS progress.view_share_codes (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    issued_by_user_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    issued_to_user_id uuid,
    recipient_label character varying(160),
    code_hash character varying(64) NOT NULL,
    code_prefix character(2) NOT NULL,
    scopes jsonb DEFAULT '[]'::jsonb NOT NULL,
    timezone character varying(64) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    first_used_at timestamp with time zone,
    last_used_at timestamp with time zone,
    single_use boolean DEFAULT true NOT NULL,
    max_uses integer DEFAULT 1 NOT NULL,
    use_count integer DEFAULT 0 NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    note character varying(240),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

    // ── public ──

      `CREATE TABLE IF NOT EXISTS public.drug_interactions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    medication_a_id uuid NOT NULL,
    medication_b_id uuid NOT NULL,
    severity public.drug_interactions_severity_enum NOT NULL,
    description text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_drug_interactions_canonical_order" CHECK ((medication_a_id < medication_b_id))
);`,

      `CREATE TABLE IF NOT EXISTS public.symptom_aliases (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    alias character varying(255) NOT NULL,
    "symptomId" uuid
);`,

      `CREATE TABLE IF NOT EXISTS public.symptom_categories (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying NOT NULL,
    description character varying,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS public.symptoms (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(255) NOT NULL,
    medical_code character varying(100),
    description text,
    is_custom boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    "categoryId" uuid
);`,

    // ── reminder ──

      `CREATE TABLE IF NOT EXISTS reminder.reminder (
    reminder_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid,
    created_by_user_id uuid,
    user_id uuid,
    entity_type character varying(50) NOT NULL,
    entity_id uuid NOT NULL,
    schedule_config jsonb NOT NULL,
    metadata jsonb,
    next_trigger_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    status character varying(30) DEFAULT 'active'::character varying NOT NULL,
    timezone character varying(50) DEFAULT 'UTC'::character varying NOT NULL,
    last_triggered_at timestamp with time zone,
    execution_count integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS reminder.reminder_execution (
    execution_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    reminder_id uuid NOT NULL,
    occurrence_id uuid,
    attempt_number integer DEFAULT 1 NOT NULL,
    triggered_at timestamp with time zone NOT NULL,
    status character varying(30) DEFAULT 'processing'::character varying NOT NULL,
    error_message text,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS reminder.reminder_occurrences (
    occurrence_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    reminder_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    due_at timestamp with time zone NOT NULL,
    status character varying(30) DEFAULT 'due'::character varying NOT NULL,
    actioned_at timestamp with time zone,
    actioned_by_user_id uuid,
    action_reason text,
    claim_token uuid,
    claimed_at timestamp with time zone,
    dispatched_at timestamp with time zone,
    delivery_failed_at timestamp with time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);`,

    // ── routine ──

      `CREATE TABLE IF NOT EXISTS routine.blocks (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    routine_id uuid NOT NULL,
    title character varying(100) NOT NULL,
    order_index integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS routine.items (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    block_id uuid NOT NULL,
    item_type routine.items_item_type_enum NOT NULL,
    reference_id uuid,
    schedule_type routine.items_schedule_type_enum NOT NULL,
    schedule_config jsonb NOT NULL,
    duration_minutes integer,
    instructions text,
    order_index integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS routine.routines (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    owner_user_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    recipient_id uuid,
    title character varying(150) NOT NULL,
    description text,
    status routine.routines_status_enum DEFAULT 'draft'::routine.routines_status_enum NOT NULL,
    start_date timestamp with time zone,
    end_date timestamp with time zone,
    timezone character varying(50) DEFAULT 'UTC'::character varying NOT NULL,
    is_template boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS routine.tasks (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    routine_id uuid NOT NULL,
    block_id uuid NOT NULL,
    item_id uuid NOT NULL,
    owner_user_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    completed_at timestamp with time zone,
    completed_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

    // ── symptom ──

      `CREATE TABLE IF NOT EXISTS symptom.symptom_log_items (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    log_id uuid NOT NULL,
    symptom_id uuid NOT NULL,
    severity integer NOT NULL,
    CONSTRAINT "CHK_symptom_log_item_severity_range" CHECK (((severity >= 0) AND (severity <= 10)))
);`,

      `CREATE TABLE IF NOT EXISTS symptom.symptom_logs (
    log_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    plan_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    recorded_by_user_id uuid NOT NULL,
    user_id uuid,
    profile_id uuid,
    logged_at timestamp with time zone NOT NULL,
    log_day date NOT NULL,
    timezone character varying(100),
    mood_score integer,
    note text,
    legacy_source uuid,
    legacy_source_id uuid,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_symptom_log_day_format" CHECK (((log_day)::text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text)),
    CONSTRAINT "CHK_symptom_log_mood_range" CHECK (((mood_score IS NULL) OR ((mood_score >= 0) AND (mood_score <= 10))))
);`,

      `CREATE TABLE IF NOT EXISTS symptom.symptom_plan_items (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    plan_id uuid NOT NULL,
    symptom_id uuid NOT NULL,
    baseline integer,
    CONSTRAINT "CHK_symptom_plan_item_baseline_range" CHECK (((baseline IS NULL) OR ((baseline >= 0) AND (baseline <= 10))))
);`,

      `CREATE TABLE IF NOT EXISTS symptom.symptom_plans (
    plan_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid NOT NULL,
    created_by_user_id uuid NOT NULL,
    user_id uuid,
    profile_id uuid,
    frequency_type symptom.symptom_plans_frequency_type_enum NOT NULL,
    frequency_config json,
    default_baseline integer,
    cycle_on_days integer,
    cycle_off_days integer,
    timezone character varying(100),
    active boolean DEFAULT true NOT NULL,
    start_date date NOT NULL,
    end_date date,
    legacy_source uuid,
    legacy_source_id uuid,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_symptom_plan_baseline_range" CHECK (((default_baseline IS NULL) OR ((default_baseline >= 0) AND (default_baseline <= 10)))),
    CONSTRAINT "CHK_symptom_plan_cycle_off_days" CHECK (((cycle_off_days IS NULL) OR (cycle_off_days > 0))),
    CONSTRAINT "CHK_symptom_plan_cycle_on_days" CHECK (((cycle_on_days IS NULL) OR (cycle_on_days > 0)))
);`,

      `CREATE TABLE IF NOT EXISTS symptom.symptom_reminder_links (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    plan_id uuid NOT NULL,
    reminder_id uuid NOT NULL
);`,

    // ── tracking ──

      `CREATE TABLE IF NOT EXISTS tracking.patient_health_logs (
    health_log_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid NOT NULL,
    log_date date NOT NULL,
    mood character varying(100),
    sleep_quality integer,
    general_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS tracking.patient_symptoms (
    patient_symptom_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid NOT NULL,
    symptom_name character varying(255) NOT NULL,
    severity integer,
    notes text,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS tracking.patient_vitals (
    vital_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid NOT NULL,
    vital_type character varying(100) NOT NULL,
    value character varying(100) NOT NULL,
    unit character varying(50),
    recorded_at timestamp with time zone DEFAULT now() NOT NULL
);`,

    // ── user_profiles ──

      `CREATE TABLE IF NOT EXISTS user_profiles.caregiver_invites (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid NOT NULL,
    email character varying(255) NOT NULL,
    token character varying(255) NOT NULL,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    permissions text[],
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS user_profiles.caregivers (
    caregiver_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    relationship_to_patient character varying(100),
    profile_picture_url character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS user_profiles.patient_caregiver_audit_logs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    patient_id uuid NOT NULL,
    caregiver_id uuid,
    action character varying(100) NOT NULL,
    performed_by uuid,
    old_permissions text[],
    new_permissions text[],
    created_at timestamp without time zone DEFAULT now() NOT NULL
);`,

      `CREATE TABLE IF NOT EXISTS user_profiles.patient_caregivers (
    patient_id uuid NOT NULL,
    caregiver_id uuid NOT NULL,
    permissions character varying[],
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone
);`,

      `CREATE TABLE IF NOT EXISTS user_profiles.patients (
    patient_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    date_of_birth date,
    gender character varying(50),
    profile_picture_url character varying(255),
    preferred_language character varying(10) DEFAULT 'fa'::character varying NOT NULL,
    timezone character varying(100) DEFAULT 'Asia/Tehran'::character varying NOT NULL,
    status user_profiles.patients_status_enum DEFAULT 'active'::user_profiles.patients_status_enum NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    nickname character varying(100),
    avatar_color character varying(7),
    avatar_icon character varying(100),
    is_self boolean DEFAULT false NOT NULL,
    onboarding_step character varying(50)
);`,

      `CREATE TABLE IF NOT EXISTS user_profiles.pharmacists (
    pharmacist_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    pharmacy_id uuid,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    license_number character varying(100) NOT NULL,
    profile_picture_url character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_pharmacist_license_nonempty" CHECK ((length((license_number)::text) > 0))
);`,

    // ── activity ──

      `ALTER TABLE ONLY activity.activity_templates
    ADD CONSTRAINT "PK_5b97772e9a57c3c087df8bf2b70" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY activity.reminder_interactions
    ADD CONSTRAINT "PK_c015b0fc3c2ad790ac5e14f49e6" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY activity.activity_reminder_links
    ADD CONSTRAINT "PK_cd88dc417119d7698443527ba95" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY activity.activity_daily_stats
    ADD CONSTRAINT "PK_e0ae868806a5bb40fd6e1499765" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY activity.activity_logs
    ADD CONSTRAINT "PK_f25287b6140c5ba18d38776a796" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY activity.activity_plans
    ADD CONSTRAINT "PK_fecb6bcf3c615dbd7d87687d508" PRIMARY KEY (id);`,

    // ── audit ──

      `ALTER TABLE ONLY audit.medical_audit_log
    ADD CONSTRAINT "PK_49f6c088db11b564d359425ccee" PRIMARY KEY (id);`,

    // ── auth ──

      `ALTER TABLE ONLY auth.user_verification_tokens
    ADD CONSTRAINT "PK_242a433380ef8ad1a2e2aa3ff1f" PRIMARY KEY (token_id);`,

      `ALTER TABLE ONLY auth.users
    ADD CONSTRAINT "PK_96aac72f1574b88752e9fb00089" PRIMARY KEY (user_id);`,

      `ALTER TABLE ONLY auth.user_sessions
    ADD CONSTRAINT "PK_b6c41d19165af4c69eba9ecda46" PRIMARY KEY (session_id);`,

      `ALTER TABLE ONLY auth.users
    ADD CONSTRAINT "UQ_17d1817f241f10a3dbafb169fd2" UNIQUE (phone_number);`,

      `ALTER TABLE ONLY auth.user_verification_tokens
    ADD CONSTRAINT "UQ_609aad3a7b3f0862d184941a9e7" UNIQUE (token);`,

      `ALTER TABLE ONLY auth.users
    ADD CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE (email);`,

    // ── communication ──

      `ALTER TABLE ONLY communication.chat_messages
    ADD CONSTRAINT "PK_300f1fa55a5fffb36c7763b2de8" PRIMARY KEY (message_id);`,

      `ALTER TABLE ONLY communication.chat_conversations
    ADD CONSTRAINT "PK_cc46897584a6ee394bf0dffbed7" PRIMARY KEY (conversation_id);`,

      `ALTER TABLE ONLY communication.conversation_participants
    ADD CONSTRAINT "PK_fdcd6405d74e797f10fa8360338" PRIMARY KEY (conversation_id, user_id);`,

    // ── content ──

      `ALTER TABLE ONLY content.content_article_source
    ADD CONSTRAINT "PK_0aa363a6d88078dad5dfe3b5b54" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_product
    ADD CONSTRAINT "PK_15ce9c942397353a696237346f4" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_journey
    ADD CONSTRAINT "PK_189cad991e10f203d50af6474ca" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_ranking_config
    ADD CONSTRAINT "PK_1c907a0b71ab426d75edf36e903" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_tag
    ADD CONSTRAINT "PK_340078691bcaa83d660828c372c" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_topic
    ADD CONSTRAINT "PK_34085574fe617e795306890ac60" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_symptom
    ADD CONSTRAINT "PK_4b00d846b147c905bd780f058f9" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article
    ADD CONSTRAINT "PK_4d2cf7ccbcc630b726c06e929e0" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_health_goal
    ADD CONSTRAINT "PK_508bf822654bb61b25f0c519e0a" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_user_settings
    ADD CONSTRAINT "PK_5adb07fa3e4b6e173192604e738" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_user_preference
    ADD CONSTRAINT "PK_6774c7d8a8431c9232afdcee819" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_interaction
    ADD CONSTRAINT "PK_6e1856996d52f0aab7d78d5960d" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_treatment_stage
    ADD CONSTRAINT "PK_761c2f28065cbd9305fe5701ee5" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_campaign
    ADD CONSTRAINT "PK_890dca12ecb1e4a2b6d65d34797" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_medication
    ADD CONSTRAINT "PK_8be23f265c96c7ab41231e5cad8" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_action
    ADD CONSTRAINT "PK_97507218f1412de502ef6065d47" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_journey_enrollment
    ADD CONSTRAINT "PK_a1923d4e2ad82163d14118d7922" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_action_slot
    ADD CONSTRAINT "PK_a7e8a901237d55d28d7c27fbc42" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_condition
    ADD CONSTRAINT "PK_b7ad570b6306439bc50e9a7aeaa" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_journey_step
    ADD CONSTRAINT "PK_be7ced377ddda86a3301841f114" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_treatment_stage
    ADD CONSTRAINT "PK_c1c2d6630612cffb0802ea710c2" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_topic
    ADD CONSTRAINT "PK_c3322fdb041cd4ea91d496fc714" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_audience_rule
    ADD CONSTRAINT "PK_c6a24347f527fb8cb9093f90789" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_tag
    ADD CONSTRAINT "PK_d500174b8470ca25eeedc8673ca" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_health_goal
    ADD CONSTRAINT "PK_e698b0e51845e4f82ca5da5e8e3" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_journey_progress
    ADD CONSTRAINT "PK_eb42b103f00be29ecf4156857cf" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_segment
    ADD CONSTRAINT "PK_f0ffadbc7b3bcda91c19eb86d3f" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_journey
    ADD CONSTRAINT "PK_f2d289e2c49c81b20a2a10ddfea" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY content.content_article_condition
    ADD CONSTRAINT "UQ_content_article_condition" UNIQUE (article_id, condition_id);`,

      `ALTER TABLE ONLY content.content_article_health_goal
    ADD CONSTRAINT "UQ_content_article_health_goal" UNIQUE (article_id, health_goal_id);`,

      `ALTER TABLE ONLY content.content_article_journey
    ADD CONSTRAINT "UQ_content_article_journey" UNIQUE (article_id, journey_id);`,

      `ALTER TABLE ONLY content.content_article_medication
    ADD CONSTRAINT "UQ_content_article_medication" UNIQUE (article_id, medication_id);`,

      `ALTER TABLE ONLY content.content_article_symptom
    ADD CONSTRAINT "UQ_content_article_symptom" UNIQUE (article_id, symptom_id);`,

      `ALTER TABLE ONLY content.content_article_tag
    ADD CONSTRAINT "UQ_content_article_tag" UNIQUE (article_id, tag_id);`,

      `ALTER TABLE ONLY content.content_article_topic
    ADD CONSTRAINT "UQ_content_article_topic" UNIQUE (article_id, topic_id);`,

      `ALTER TABLE ONLY content.content_article_treatment_stage
    ADD CONSTRAINT "UQ_content_article_treatment_stage" UNIQUE (article_id, stage_id);`,

      `ALTER TABLE ONLY content.content_interaction
    ADD CONSTRAINT "UQ_content_interaction_dedupe" UNIQUE (user_id, dedupe_key);`,

      `ALTER TABLE ONLY content.content_journey_enrollment
    ADD CONSTRAINT "UQ_content_journey_enrollment" UNIQUE (journey_id, user_id);`,

      `ALTER TABLE ONLY content.content_journey_progress
    ADD CONSTRAINT "UQ_content_journey_progress" UNIQUE (enrollment_id, step_id);`,

      `ALTER TABLE ONLY content.content_product
    ADD CONSTRAINT "UQ_content_product_article_medication" UNIQUE (article_id, medication_id);`,

      `ALTER TABLE ONLY content.content_ranking_config
    ADD CONSTRAINT "UQ_content_ranking_config_scope" UNIQUE (scope, scope_value);`,

      `ALTER TABLE ONLY content.content_user_preference
    ADD CONSTRAINT "UQ_content_user_preference" UNIQUE (user_id, kind, target_type, target_id);`,

    // ── measurement ──

      `ALTER TABLE ONLY measurement.records
    ADD CONSTRAINT "PK_188149422ee2454660abf1d5ee5" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY measurement.plans
    ADD CONSTRAINT "PK_3720521a81c7c24fe9b7202ba61" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY measurement.units
    ADD CONSTRAINT "PK_5a8f2f064919b587d93936cb223" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY measurement.definitions
    ADD CONSTRAINT "PK_7150abc574293b2a1063b0ed7bb" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY measurement.record_components
    ADD CONSTRAINT "PK_cb790de734ae71a7d353405a41f" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY measurement.recipients
    ADD CONSTRAINT "PK_de8fc5a9c364568f294798fe1e9" PRIMARY KEY (id);`,

    // ── medication ──

      `ALTER TABLE ONLY medication.medication_catalog
    ADD CONSTRAINT "PK_2220782c197392a09afd4c1d65b" PRIMARY KEY (medication_id);`,

      `ALTER TABLE ONLY medication.medications
    ADD CONSTRAINT "PK_253aafc53ba74993227f2e989d3" PRIMARY KEY (medication_id);`,

      `ALTER TABLE ONLY medication.medication_plans
    ADD CONSTRAINT "PK_3526c6814c67433b20a82cea190" PRIMARY KEY (plan_id);`,

      `ALTER TABLE ONLY medication.medication_categories
    ADD CONSTRAINT "PK_5e3a5aa0035e740b6c2eee9d099" PRIMARY KEY (category_id);`,

      `ALTER TABLE ONLY medication.patient_medications
    ADD CONSTRAINT "PK_6a813de56c2fcc801d6e1783ace" PRIMARY KEY (patient_medication_id);`,

      `ALTER TABLE ONLY medication.medication_inventory
    ADD CONSTRAINT "PK_8f4572e89b86ac1c2ebbc16cb53" PRIMARY KEY (inventory_id);`,

      `ALTER TABLE ONLY medication.medication_intake_logs
    ADD CONSTRAINT "PK_901f615dbac61d3ba2aab389d6c" PRIMARY KEY (log_id);`,

      `ALTER TABLE ONLY medication.medication_streak
    ADD CONSTRAINT "PK_99bc2b1d243d4906a0a30ca83e8" PRIMARY KEY (streak_id);`,

      `ALTER TABLE ONLY medication.medication_adherence
    ADD CONSTRAINT "PK_cf94064dc5cb02e812733ed9df0" PRIMARY KEY (adherence_id);`,

      `ALTER TABLE ONLY medication.medication_streak
    ADD CONSTRAINT "REL_3c11631664134ce888dc226400" UNIQUE (patient_medication_id);`,

      `ALTER TABLE ONLY medication.medication_inventory
    ADD CONSTRAINT "UQ_3de27c3cdf889a6e933b35bbf95" UNIQUE (patient_medication_id);`,

      `ALTER TABLE ONLY medication.medication_categories
    ADD CONSTRAINT "UQ_524a2d0ffac78849bc6d206077e" UNIQUE (name);`,

    // ── notification ──

      `ALTER TABLE ONLY notification.notification_preferences
    ADD CONSTRAINT "PK_6a77f93fa8a4c23acdb363df405" PRIMARY KEY (preference_id);`,

      `ALTER TABLE ONLY notification.notification_attempts
    ADD CONSTRAINT "PK_a030420d4973425e277603d5eac" PRIMARY KEY (attempt_id);`,

      `ALTER TABLE ONLY notification.notifications
    ADD CONSTRAINT "PK_eaedfe19f0f765d26afafa85956" PRIMARY KEY (notification_id);`,

      `ALTER TABLE ONLY notification.notification_templates
    ADD CONSTRAINT "PK_f0581a1da2a1b5dab8a072c59fb" PRIMARY KEY (template_id);`,

      `ALTER TABLE ONLY notification.notification_templates
    ADD CONSTRAINT "UQ_4118447024198c4ac2203a8218b" UNIQUE (name);`,

      `ALTER TABLE ONLY notification.notification_attempts
    ADD CONSTRAINT "UQ_notification_attempt_idempotency_key" UNIQUE (idempotency_key);`,

      `ALTER TABLE ONLY notification.notification_preferences
    ADD CONSTRAINT "UQ_notification_preferences_user_id" UNIQUE (user_id);`,

    // ── pharmacy ──

      `ALTER TABLE ONLY pharmacy.refill_requests
    ADD CONSTRAINT "PK_76acb3c2d708b06f9ea1cc81ed6" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY pharmacy.pharmacy_inventory
    ADD CONSTRAINT "PK_b259af3a0557b66f6a47fc80a8c" PRIMARY KEY (pharmacy_inventory_id);`,

      `ALTER TABLE ONLY pharmacy.pharmacies
    ADD CONSTRAINT "PK_c03ec98a7d5c922aec89c48b059" PRIMARY KEY (pharmacy_id);`,

      `ALTER TABLE ONLY pharmacy.pharmacy_branches
    ADD CONSTRAINT "PK_c07cb7382e668530bc560b7e7fd" PRIMARY KEY (branch_id);`,

      `ALTER TABLE ONLY pharmacy.pharmacies
    ADD CONSTRAINT "UQ_2627e3d7e208e4b6570270a2b52" UNIQUE (license_number);`,

      `ALTER TABLE ONLY pharmacy.pharmacy_inventory
    ADD CONSTRAINT "UQ_pharmacy_inventory_unique" UNIQUE (pharmacy_id, branch_id, medication_id, batch_number);`,

    // ── prescription ──

      `ALTER TABLE ONLY prescription.prescriptions
    ADD CONSTRAINT "PK_88ae21471f1463e211b485dc205" PRIMARY KEY (prescription_id);`,

      `ALTER TABLE ONLY prescription.prescription_items
    ADD CONSTRAINT "PK_b6b16fefeaf3eca91654e343394" PRIMARY KEY (prescription_item_id);`,

      `ALTER TABLE ONLY prescription.prescriptions
    ADD CONSTRAINT "UQ_prescription_idempotency_key" UNIQUE (idempotency_key);`,

    // ── progress ──

      `ALTER TABLE ONLY progress.share_access_logs
    ADD CONSTRAINT "PK_02a99bc4c51f82fc01e8b46cef0" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY progress.view_share_codes
    ADD CONSTRAINT "PK_132890451a54f5518e03e3fcff2" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY progress.pdf_export_jobs
    ADD CONSTRAINT "PK_445dedfe0fd17bf7425f017e740" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY progress.view_configs
    ADD CONSTRAINT "PK_8a389fec5533a39eac52962b19a" PRIMARY KEY (user_id, patient_id);`,

    // ── public ──

      `ALTER TABLE ONLY public.symptoms
    ADD CONSTRAINT "PK_7041f6c8f7afb75b9286c275a81" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY public.symptom_aliases
    ADD CONSTRAINT "PK_98135a413b99b20864ebe7a2ec8" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY public.drug_interactions
    ADD CONSTRAINT "PK_d568e030baddbbb88761bfaf3f7" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY public.symptom_categories
    ADD CONSTRAINT "PK_e99edc0a6dd4ee393795e938016" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY public.symptom_categories
    ADD CONSTRAINT "UQ_47a12f77b84a71e38d942cd7d9f" UNIQUE (name);`,

    // ── reminder ──

      `ALTER TABLE ONLY reminder.reminder
    ADD CONSTRAINT "PK_9ae03feb1ab32e711e6b5511a73" PRIMARY KEY (reminder_id);`,

      `ALTER TABLE ONLY reminder.reminder_execution
    ADD CONSTRAINT "PK_df3f91781c11511ce88853e8a86" PRIMARY KEY (execution_id);`,

      `ALTER TABLE ONLY reminder.reminder_occurrences
    ADD CONSTRAINT "PK_e23c5897514ad0ef7198d2e335d" PRIMARY KEY (occurrence_id);`,

    // ── routine ──

      `ALTER TABLE ONLY routine.routines
    ADD CONSTRAINT "PK_6847e8f0f74e65a6f10409dee9f" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY routine.blocks
    ADD CONSTRAINT "PK_8244fa1495c4e9222a01059244b" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY routine.tasks
    ADD CONSTRAINT "PK_8d12ff38fcc62aaba2cab748772" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY routine.items
    ADD CONSTRAINT "PK_ba5885359424c15ca6b9e79bcf6" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY routine.blocks
    ADD CONSTRAINT "UQ_routine_block_order" UNIQUE (routine_id, order_index);`,

      `ALTER TABLE ONLY routine.tasks
    ADD CONSTRAINT "UQ_routine_task_occurrence" UNIQUE (routine_id, item_id, scheduled_at);`,

    // ── symptom ──

      `ALTER TABLE ONLY symptom.symptom_plans
    ADD CONSTRAINT "PK_011fed6a4c77680e43a742ecf3c" PRIMARY KEY (plan_id);`,

      `ALTER TABLE ONLY symptom.symptom_reminder_links
    ADD CONSTRAINT "PK_012b374e2b9fc1983eff1d5444a" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY symptom.symptom_logs
    ADD CONSTRAINT "PK_8577519e833c0e1d308a455b2c4" PRIMARY KEY (log_id);`,

      `ALTER TABLE ONLY symptom.symptom_plan_items
    ADD CONSTRAINT "PK_f11e92006692021f11c82b4fce9" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY symptom.symptom_log_items
    ADD CONSTRAINT "PK_fe02c89cab97e90d1d9ebfe2962" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY symptom.symptom_logs
    ADD CONSTRAINT "UQ_symptom_log_patient_plan_day" UNIQUE (patient_id, plan_id, log_day);`,

      `ALTER TABLE ONLY symptom.symptom_reminder_links
    ADD CONSTRAINT "UQ_symptom_reminder_link_plan" UNIQUE (plan_id);`,

    // ── tracking ──

      `ALTER TABLE ONLY tracking.patient_symptoms
    ADD CONSTRAINT "PK_324a0372b91b3d048df9e9ba3df" PRIMARY KEY (patient_symptom_id);`,

      `ALTER TABLE ONLY tracking.patient_vitals
    ADD CONSTRAINT "PK_6085a392128f020d845c592b366" PRIMARY KEY (vital_id);`,

      `ALTER TABLE ONLY tracking.patient_health_logs
    ADD CONSTRAINT "PK_626c6d877cb01b3efafc3f5d081" PRIMARY KEY (health_log_id);`,

      `ALTER TABLE ONLY tracking.patient_health_logs
    ADD CONSTRAINT "UQ_401563cb1359dc0ea6a7fd44029" UNIQUE (patient_id, log_date);`,

    // ── user_profiles ──

      `ALTER TABLE ONLY user_profiles.patients
    ADD CONSTRAINT "PK_1dc2db3a63a0bf2388fbfee86b1" PRIMARY KEY (patient_id);`,

      `ALTER TABLE ONLY user_profiles.pharmacists
    ADD CONSTRAINT "PK_517b5b3c4a224b815a51161eca5" PRIMARY KEY (pharmacist_id);`,

      `ALTER TABLE ONLY user_profiles.patient_caregiver_audit_logs
    ADD CONSTRAINT "PK_5d3ea5be223df57fb435f418a33" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY user_profiles.patient_caregivers
    ADD CONSTRAINT "PK_c76a9c82ee6d27515185edd76ad" PRIMARY KEY (patient_id, caregiver_id);`,

      `ALTER TABLE ONLY user_profiles.caregivers
    ADD CONSTRAINT "PK_d2affb8bf4a1b37a5cf28274822" PRIMARY KEY (caregiver_id);`,

      `ALTER TABLE ONLY user_profiles.caregiver_invites
    ADD CONSTRAINT "PK_f7015bfc1e58c70fc12925ffe90" PRIMARY KEY (id);`,

      `ALTER TABLE ONLY user_profiles.pharmacists
    ADD CONSTRAINT "UQ_20917bb76df28103939a5b2fd24" UNIQUE (license_number);`,

      `ALTER TABLE ONLY user_profiles.pharmacists
    ADD CONSTRAINT "UQ_3758468f7a628abd125fc0ee40d" UNIQUE (user_id);`,

      `ALTER TABLE ONLY user_profiles.caregiver_invites
    ADD CONSTRAINT "UQ_3936c8b3c7ba00439921e42f299" UNIQUE (token);`,

      `ALTER TABLE ONLY user_profiles.caregivers
    ADD CONSTRAINT "UQ_655a3051fc7e8ba600f9edf1f3e" UNIQUE (user_id);`,

    // ── activity ──

      `CREATE INDEX IF NOT EXISTS "IDX_0ae750b55a4ccb59079c5efdf3" ON activity.activity_logs USING btree (patient_id, logged_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_145faff618d046fa5c1489bf19" ON activity.reminder_interactions USING btree (activity_plan_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_1c84cc9084880fb8f03d610a1a" ON activity.reminder_interactions USING btree (reminder_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_6ab550f18ead55042d50c951f9" ON activity.activity_plans USING btree (profile_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_76a46d1afeec7782ce0e8783af" ON activity.activity_reminder_links USING btree (reminder_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a7ea67061de2bd1fac0a5622d4" ON activity.reminder_interactions USING btree (reminder_occurrence_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_aadfd4aed7d2084a9cbc686e4b" ON activity.activity_plans USING btree (created_by_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_cfd8906a04703137e54d5d1ae3" ON activity.activity_plans USING btree (patient_id, active);`,

      `CREATE INDEX IF NOT EXISTS "IDX_daca68049b22525160a3656c81" ON activity.activity_logs USING btree (profile_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_ea23b846d1a6b32f07429dbbbc" ON activity.activity_logs USING btree (activity_plan_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_f7ac860e34687d674438fa7098" ON activity.activity_templates USING btree (key);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_activity_daily_stats_patient_plan_date" ON activity.activity_daily_stats USING btree (patient_id, activity_plan_id, date);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_activity_reminder_link_plan" ON activity.activity_reminder_links USING btree (activity_plan_id);`,

    // ── audit ──

      `CREATE INDEX IF NOT EXISTS "IDX_38af6efd4e12852c2ab7a4ae8f" ON audit.medical_audit_log USING btree (entity_type);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a523cb008df68c2b62cdd0d36e" ON audit.medical_audit_log USING btree (entity_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_afb15de010a4112e32454538d1" ON audit.medical_audit_log USING btree (performed_by);`,

    // ── communication ──

      `CREATE INDEX IF NOT EXISTS "IDX_1531d800679a2491503c87b47b" ON communication.chat_conversations USING btree (type);`,

      `CREATE INDEX IF NOT EXISTS "IDX_3d623662d4ee1219b23cf61e64" ON communication.chat_messages USING btree (conversation_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9e5fc47ecb06d4d7b84633b171" ON communication.chat_messages USING btree (sender_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a7f41f6eb6b5d2526800d49583" ON communication.chat_messages USING btree (sent_at);`,

    // ── content ──

      `CREATE INDEX IF NOT EXISTS "IDX_0478695bdcd35ba13ee3b6f14e" ON content.content_article_source USING btree (article_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_086ec85eafeee246a58b009471" ON content.content_article_topic USING btree (topic_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_28fcd8703732ab3f2e9594b4c3" ON content.content_article USING btree (author_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_2b8875b058e10398d5d9e8bebd" ON content.content_article USING btree (scheduled_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_2e98464fcf25510e859410cb49" ON content.content_interaction USING btree (article_id, kind);`,

      `CREATE INDEX IF NOT EXISTS "IDX_49f2ed3fe9f10af811e437d85e" ON content.content_journey_progress USING btree (enrollment_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_4d45e76ea1d34d052950aa1cb3" ON content.content_audience_rule USING btree (effect, enabled);`,

      `CREATE INDEX IF NOT EXISTS "IDX_595c52ce51b1270560c72c3316" ON content.content_action USING btree (kind, enabled);`,

      `CREATE INDEX IF NOT EXISTS "IDX_718be7cc09f8059026b0fb0985" ON content.content_campaign USING btree (placement, status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_75c936761a5eb9a997e1c9e3db" ON content.content_interaction USING btree (campaign_id, kind);`,

      `CREATE INDEX IF NOT EXISTS "IDX_7a21f095a24f83fa8005f5e199" ON content.content_user_preference USING btree (user_id, kind);`,

      `CREATE INDEX IF NOT EXISTS "IDX_854b35be201d5709169a63eac8" ON content.content_product USING btree (slot_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_8640ba29c6d92e4082296919c7" ON content.content_action_slot USING btree (article_id, "position");`,

      `CREATE INDEX IF NOT EXISTS "IDX_89363cdb4a50d28c0043441413" ON content.content_article_journey USING btree (journey_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_8e34a6c05d935eafc29f4d2c7b" ON content.content_article_symptom USING btree (symptom_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_94bf08b9cb54ddc282a7c8b176" ON content.content_article USING btree (status, published_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_94ddfc2a18903f8e16569f3b23" ON content.content_journey_step USING btree (journey_id, day_offset);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9551d25f51a59fd7a6593df779" ON content.content_article_tag USING btree (tag_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9840516d68f9c9146a6fe43ef9" ON content.content_article USING btree (main_topic_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9d46a6ac8b4cc5ca22600aad20" ON content.content_article USING btree (status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a507ad36b566779f007501a592" ON content.content_article_condition USING btree (condition_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_b11a250f43ee552d6e3c0ada6c" ON content.content_action_slot USING btree (action_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d093802a60b7fffb03a1ac3c97" ON content.content_product USING btree (medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d0ae7fa259cb5dd31adec050a9" ON content.content_campaign USING btree (status, start_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d30545d6f4d4610c615e396e97" ON content.content_ranking_config USING btree (enabled);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d6c88377f9fcd5be62d78a6b92" ON content.content_audience_rule USING btree (subject_type, subject_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_da76d02e706568df56e3517506" ON content.content_journey_enrollment USING btree (user_id, status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_daf8cb718504523b6abfc04d69" ON content.content_segment USING btree (enabled);`,

      `CREATE INDEX IF NOT EXISTS "IDX_eae665d9f70da254b5ad1a8e44" ON content.content_interaction USING btree (user_id, kind, occurred_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_fa3f1978e3c38fc47f27227a08" ON content.content_article_medication USING btree (medication_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_article_slug" ON content.content_article USING btree (slug);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_campaign_slug" ON content.content_campaign USING btree (slug);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_health_goal_code" ON content.content_health_goal USING btree (code);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_journey_slug" ON content.content_journey USING btree (slug);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_segment_slug" ON content.content_segment USING btree (slug);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_tag_slug" ON content.content_tag USING btree (slug);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_topic_slug" ON content.content_topic USING btree (slug);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_treatment_stage_code" ON content.content_treatment_stage USING btree (code);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_content_user_settings_user" ON content.content_user_settings USING btree (user_id);`,

    // ── measurement ──

      `CREATE INDEX IF NOT EXISTS "IDX_0c507922ddbb522dfe99080d74" ON measurement.recipients USING btree (owner_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_0e1f70a9288ad4c73c4eb82768" ON measurement.plans USING btree (created_by_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_0e73b51281088f7ae72be4be4b" ON measurement.definitions USING btree (category);`,

      `CREATE INDEX IF NOT EXISTS "IDX_213928441924a5a80ac852604b" ON measurement.recipients USING btree (owner_user_id, is_self);`,

      `CREATE INDEX IF NOT EXISTS "IDX_2322544d9ec92248fae70beaa9" ON measurement.records USING btree (measurement_plan_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_32d4ede51698d3b127accdbf7a" ON measurement.definitions USING btree (slug);`,

      `CREATE INDEX IF NOT EXISTS "IDX_33c647e162dbf32158360c3e4e" ON measurement.plans USING btree (measurement_definition_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_47635c1ab22d02fc3ebae3608b" ON measurement.units USING btree (code);`,

      `CREATE INDEX IF NOT EXISTS "IDX_4b7dce74c615e2cd1406f76ff1" ON measurement.plans USING btree (owner_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_4d37c01a04a14acc6d305e64d2" ON measurement.records USING btree (recorded_by_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_5a0d1992726f79e312f9d7eeef" ON measurement.plans USING btree (recipient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_8a0ecceb2801572f6a243510a1" ON measurement.plans USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9b719891e66e83ece119fc0b59" ON measurement.record_components USING btree (measurement_record_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9eb9b55311acc8c660de4916e7" ON measurement.records USING btree (measurement_definition_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9f48ef3635529b001d3b06cce0" ON measurement.plans USING btree (status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_aedef3dbff960ad06bd53c7075" ON measurement.records USING btree (patient_id, recorded_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_e50f6eacc5b2a353ded97c1a88" ON measurement.recipients USING btree (patient_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_measurement_record_component_key" ON measurement.record_components USING btree (measurement_record_id, component_key);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_measurement_record_legacy_source" ON measurement.records USING btree (legacy_source, legacy_source_id) WHERE (legacy_source_id IS NOT NULL);`,

    // ── medication ──

      `CREATE INDEX IF NOT EXISTS "IDX_152051d6bbd2740855e43b058f" ON medication.medications USING btree (strength);`,

      `CREATE INDEX IF NOT EXISTS "IDX_1e8deb6a3377419c64a3605e82" ON medication.medications USING btree (brand_name);`,

      `CREATE INDEX IF NOT EXISTS "IDX_2f5449f0d302e0c0f877bc8dca" ON medication.medication_adherence USING btree (patient_medication_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_3c11631664134ce888dc226400" ON medication.medication_streak USING btree (patient_medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_3de27c3cdf889a6e933b35bbf9" ON medication.medication_inventory USING btree (patient_medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_4c71a8a6de0a811702d1ef8d73" ON medication.medications USING btree (name);`,

      `CREATE INDEX IF NOT EXISTS "IDX_56a6969141ca9c8044ee962c84" ON medication.medication_adherence USING btree (medication_plan_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_570a6da7ee5f4eb8800b792b5c" ON medication.medication_intake_logs USING btree (patient_medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_5d81fe80bcf1b7caffc898d877" ON medication.medications USING btree (dosage_form);`,

      `CREATE INDEX IF NOT EXISTS "IDX_67f581a6016c926734d9944520" ON medication.medication_catalog USING btree (category_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_682cc223c7f1d536d8804734a1" ON medication.medication_intake_logs USING btree (taken_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_7cee508a6a8983eb9240717375" ON medication.medication_catalog USING btree (name);`,

      `CREATE INDEX IF NOT EXISTS "IDX_7d1cc564006336f7f69736ec7d" ON medication.medications USING btree (category_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_90baf7f4788d367ed501d0aedc" ON medication.medication_intake_logs USING btree (medication_plan_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a09d642687d127ddbe26438fe5" ON medication.medication_intake_logs USING btree (expected_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a12446d11cc96949fd19c777ac" ON medication.medications USING btree (generic_name);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a928d160783f847da7e3bbe759" ON medication.medication_plans USING btree (patient_medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_bc64c3f6e322128db3d00f512c" ON medication.medication_adherence USING btree (expected_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_c8af234be84925fb65345f93af" ON medication.patient_medications USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_e103aec795e631c78a18d7cb43" ON medication.patient_medications USING btree (medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_f27b04d4615bee5c526b84678d" ON medication.patient_medications USING btree (patient_id, is_active);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_adherence_patient_expected" ON medication.medication_adherence USING btree (patient_medication_id, expected_at);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_medication_intake_patient_expected" ON medication.medication_intake_logs USING btree (patient_medication_id, expected_at);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_patient_medications_active" ON medication.patient_medications USING btree (patient_id, medication_id) WHERE (is_active = true);`,

    // ── notification ──

      `CREATE INDEX IF NOT EXISTS "IDX_1d992705797d7d2d5a3853ad9c" ON notification.notifications USING btree (priority);`,

      `CREATE INDEX IF NOT EXISTS "IDX_337dace453e1046c14ff67c4dc" ON notification.notification_attempts USING btree (provider);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_4118447024198c4ac2203a8218" ON notification.notification_templates USING btree (name);`,

      `CREATE INDEX IF NOT EXISTS "IDX_52fe65e6e1ac7d827e0355a12f" ON notification.notification_attempts USING btree (claim_token);`,

      `CREATE INDEX IF NOT EXISTS "IDX_6273078bf5defa5a897ef217bd" ON notification.notifications USING btree (patient_medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_64c90edc7310c6be7c10c96f67" ON notification.notification_preferences USING btree (user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_76ec29d7094708367ebce4e596" ON notification.notifications USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_77d2d971c58759c2e2249ce7d0" ON notification.notifications USING btree (status, created_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_792987b8f69d0793d24690b0bb" ON notification.notification_attempts USING btree (claimed_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_801d3906f69e003753ba0060ec" ON notification.notification_attempts USING btree (reminder_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9a8a82462cab47c73d25f49261" ON notification.notifications USING btree (user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9b1440906dc932879bce80e3fb" ON notification.notification_attempts USING btree (status, created_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a831cffa92f2f7a55afc227122" ON notification.notification_attempts USING btree (channel);`,

      `CREATE INDEX IF NOT EXISTS "IDX_aee0b650dc7d27fff5bc0cb906" ON notification.notifications USING btree (reminder_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d5187b87a98e2dae0ef2086919" ON notification.notifications USING btree (medication_plan_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d90c2cca7adcde614cbc123c43" ON notification.notifications USING btree (reminder_occurrence_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_e68ad1df80d5ae0c1378753b54" ON notification.notification_attempts USING btree (notification_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_e84edef23cae66100ee9ee8d14" ON notification.notification_attempts USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_ea8acf630f52dcf6f93b461178" ON notification.notification_attempts USING btree (reminder_occurrence_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_f2d55235c08cc1d7bbd649256d" ON notification.notifications USING btree (channel, status);`,

    // ── pharmacy ──

      `CREATE INDEX IF NOT EXISTS "IDX_0453d030d5119e4ce8d15c37f7" ON pharmacy.refill_requests USING btree (status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_0cde3ce79545545d508be6f371" ON pharmacy.pharmacy_inventory USING btree (branch_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_1b51bf42d661dd1717ae7f24a8" ON pharmacy.pharmacy_inventory USING btree (medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_1ef4a18044df9379d1c349c9bc" ON pharmacy.refill_requests USING btree (patient_medication_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_2627e3d7e208e4b6570270a2b5" ON pharmacy.pharmacies USING btree (license_number);`,

      `CREATE INDEX IF NOT EXISTS "IDX_2acc1f6519a870e9fa039b7482" ON pharmacy.pharmacy_branches USING btree (pharmacy_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_397e465d9a72fa00b7c3551553" ON pharmacy.pharmacies USING btree (owner_pharmacist_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a1a885c578c172d6dcc3bf0b62" ON pharmacy.refill_requests USING btree (pharmacy_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_c341a55f5dc2e75b01044269fa" ON pharmacy.pharmacy_inventory USING btree (pharmacy_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_c9c2115dce11dba7dd0d534ad2" ON pharmacy.pharmacies USING btree (name);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d2caa4d846d7a02bd3c3a67e0b" ON pharmacy.refill_requests USING btree (patient_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_refill_requests_pending_patient_medication" ON pharmacy.refill_requests USING btree (patient_medication_id) WHERE ((status)::text = 'PENDING'::text);`,

    // ── prescription ──

      `CREATE INDEX IF NOT EXISTS "IDX_353541fc72a67127012dc5e332" ON prescription.prescriptions USING btree (pharmacy_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_414e0cee0efdee5a65a2bad9cd" ON prescription.prescriptions USING btree (status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_91cb772a0dadd87013d2bd5ab4" ON prescription.prescriptions USING btree (prescription_date);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9389db557647131856661f7d7b" ON prescription.prescriptions USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a603d92d4a8459db5fbe45a4ae" ON prescription.prescription_items USING btree (prescription_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_bdd894bcec5ec466cb52e6bab0" ON prescription.prescriptions USING btree (idempotency_key);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d53fb91e2523eb6d5d38ccb65b" ON prescription.prescriptions USING btree (pharmacist_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_dcb2e6ee4fcd4f07516ea88758" ON prescription.prescription_items USING btree (medication_id);`,

    // ── progress ──

      `CREATE INDEX IF NOT EXISTS "IX_progress_export_patient_month" ON progress.pdf_export_jobs USING btree (patient_id, month_key);`,

      `CREATE INDEX IF NOT EXISTS "IX_progress_export_status_created" ON progress.pdf_export_jobs USING btree (status, created_at);`,

      `CREATE INDEX IF NOT EXISTS "IX_progress_share_issuer" ON progress.view_share_codes USING btree (issued_by_user_id, status);`,

      `CREATE INDEX IF NOT EXISTS "IX_progress_share_log_actor" ON progress.share_access_logs USING btree (actor_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IX_progress_share_log_code" ON progress.share_access_logs USING btree (share_code_id, created_at);`,

      `CREATE INDEX IF NOT EXISTS "IX_progress_share_subject" ON progress.view_share_codes USING btree (patient_id, status);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_progress_export_open_job" ON progress.pdf_export_jobs USING btree (requested_by, patient_id, month_key) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'running'::character varying])::text[]));`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_progress_share_active_per_issuer" ON progress.view_share_codes USING btree (issued_by_user_id, patient_id) WHERE ((status)::text = 'active'::text);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_progress_share_code_hash" ON progress.view_share_codes USING btree (code_hash);`,

    // ── public ──

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_b164d6568d7710d8e0076f6392" ON public.symptoms USING btree (name);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_d736bf1781ed4a171ca9dd6c93" ON public.symptom_aliases USING btree (alias);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_drug_interactions_canonical_pair" ON public.drug_interactions USING btree (medication_a_id, medication_b_id);`,

    // ── reminder ──

      `CREATE INDEX IF NOT EXISTS "IDX_10d7afbccf884c9b72a2d11b38" ON reminder.reminder USING btree (next_trigger_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_7980a7d49d92d3b9cc21ebfb6d" ON reminder.reminder_occurrences USING btree (claim_token);`,

      `CREATE INDEX IF NOT EXISTS "IDX_7ca6d595d21eb8b0bfbe7ced1b" ON reminder.reminder_occurrences USING btree (patient_id, due_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_8ac36bcfdfd55c9019fb40dc34" ON reminder.reminder USING btree (entity_type, entity_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9434e46b700860424003f64eed" ON reminder.reminder USING btree (patient_id, status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_9e71c977b6f6f17f86357a5b11" ON reminder.reminder_occurrences USING btree (status, due_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a0e9ca5c0e6ec30180c42df3dc" ON reminder.reminder_execution USING btree (occurrence_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_f2b96e52e1773056c861d42ac8" ON reminder.reminder_execution USING btree (reminder_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_reminder_active_entity" ON reminder.reminder USING btree (entity_type, entity_id) WHERE ((status)::text = 'active'::text);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_reminder_execution_occurrence_attempt" ON reminder.reminder_execution USING btree (occurrence_id, attempt_number) WHERE (occurrence_id IS NOT NULL);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_reminder_occurrence_due" ON reminder.reminder_occurrences USING btree (reminder_id, due_at) WHERE ((status)::text <> 'cancelled'::text);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS uq_reminder_active_entity ON reminder.reminder USING btree (entity_type, entity_id) WHERE ((status)::text = 'ACTIVE'::text);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS uq_reminder_occurrence_due ON reminder.reminder_occurrences USING btree (reminder_id, due_at);`,

    // ── routine ──

      `CREATE INDEX IF NOT EXISTS "IDX_129b08952711d4f8aa2d3a593f" ON routine.routines USING btree (status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_46bf79e0d22773faf81fd832aa" ON routine.routines USING btree (owner_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_5865213faaeb0376936dcca7a8" ON routine.tasks USING btree (routine_id, scheduled_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_66a3236dbe58099fd78390b202" ON routine.tasks USING btree (patient_id, status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_6c3bd511d265a0a4d109868a22" ON routine.routines USING btree (patient_id, status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_7ab5bab8105529e1e0b12f3ea6" ON routine.routines USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_88495d3b8d869643f11d7aa450" ON routine.tasks USING btree (item_id, status);`,

      `CREATE INDEX IF NOT EXISTS "IDX_8ab0992ad8874d1cbb61417628" ON routine.items USING btree (reference_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_a36b8b63d5248a5bb22f18b2ae" ON routine.items USING btree (block_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_c6538099ad08423cd9898e2d8f" ON routine.items USING btree (item_type);`,

      `CREATE INDEX IF NOT EXISTS "IDX_d076d3ffad8b1eb71a9260a12b" ON routine.tasks USING btree (status, scheduled_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_e087e7512a17a5bcab2b25a168" ON routine.blocks USING btree (routine_id);`,

    // ── symptom ──

      `CREATE INDEX IF NOT EXISTS "IDX_21eda2541e91562b4626f5c42a" ON symptom.symptom_reminder_links USING btree (reminder_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_35cf660f264c68de50a9a7a2dc" ON symptom.symptom_plans USING btree (patient_id, active);`,

      `CREATE INDEX IF NOT EXISTS "IDX_5e1da006dcfd54947d7f31f54e" ON symptom.symptom_logs USING btree (patient_id, logged_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_6c3589bd8d347612a06f26f038" ON symptom.symptom_plans USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_6d3abba73ab781e597f7f14c11" ON symptom.symptom_plans USING btree (created_by_user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_7630fb92f1bba9640a0f3b3c1d" ON symptom.symptom_logs USING btree (recorded_by_user_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_a531e0fa1c3c4e3a23024d25ab" ON symptom.symptom_plan_items USING btree (plan_id, symptom_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_d044ef90c3823f97b2af317d2f" ON symptom.symptom_log_items USING btree (log_id, symptom_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_fdc432d5c8da7805cf7786336a" ON symptom.symptom_logs USING btree (plan_id);`,

    // ── tracking ──

      `CREATE INDEX IF NOT EXISTS "IDX_1dbf7ac15b8254825cf2838acf" ON tracking.patient_health_logs USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_53932386be037555eaf001bcba" ON tracking.patient_vitals USING btree (recorded_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_5877a715e3a4b99d9ec3cccd97" ON tracking.patient_vitals USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_88a6ef7d1fbd5b1de2cd0c63d7" ON tracking.patient_symptoms USING btree (recorded_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_ebf44c1cafc32836e54ead094b" ON tracking.patient_symptoms USING btree (patient_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_f80b456664dba93f58faf2fbbf" ON tracking.patient_health_logs USING btree (log_date);`,

    // ── user_profiles ──

      `CREATE INDEX IF NOT EXISTS "IDX_070bd0af8cf1f633ddeea358eb" ON user_profiles.caregiver_invites USING btree (patient_id, status);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_3758468f7a628abd125fc0ee40" ON user_profiles.pharmacists USING btree (user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_497a93a09adfc19f918f5b7931" ON user_profiles.patient_caregiver_audit_logs USING btree (performed_by);`,

      `CREATE INDEX IF NOT EXISTS "IDX_51d11e5e9f13e0916c64778848" ON user_profiles.pharmacists USING btree (pharmacy_id);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_655a3051fc7e8ba600f9edf1f3" ON user_profiles.caregivers USING btree (user_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_89e77097629e3324d5861436ed" ON user_profiles.patient_caregiver_audit_logs USING btree (caregiver_id);`,

      `CREATE INDEX IF NOT EXISTS "IDX_8cefc705b395365829c08b014b" ON user_profiles.patient_caregiver_audit_logs USING btree (patient_id, created_at);`,

      `CREATE INDEX IF NOT EXISTS "IDX_ad4fe4f1303eb3d12bb0a12ef3" ON user_profiles.caregiver_invites USING btree (patient_id, email);`,

      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_patients_user_id" ON user_profiles.patients USING btree (user_id) WHERE (user_id IS NOT NULL);`,

    // ── activity ──

      `ALTER TABLE ONLY activity.reminder_interactions
    ADD CONSTRAINT "FK_145faff618d046fa5c1489bf194" FOREIGN KEY (activity_plan_id) REFERENCES activity.activity_plans(id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY activity.activity_plans
    ADD CONSTRAINT "FK_174e38d159170f709ba00a31381" FOREIGN KEY (template_id) REFERENCES activity.activity_templates(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY activity.reminder_interactions
    ADD CONSTRAINT "FK_1c84cc9084880fb8f03d610a1a8" FOREIGN KEY (reminder_id) REFERENCES reminder.reminder(reminder_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY activity.activity_logs
    ADD CONSTRAINT "FK_3b8793991cf7bdffa5d7cb85d1f" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY activity.activity_daily_stats
    ADD CONSTRAINT "FK_46dd1a14bb88264d9bd6230c0a7" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY activity.activity_daily_stats
    ADD CONSTRAINT "FK_73d56d950a18282315c95ed8eb4" FOREIGN KEY (activity_plan_id) REFERENCES activity.activity_plans(id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY activity.activity_reminder_links
    ADD CONSTRAINT "FK_76a46d1afeec7782ce0e8783af3" FOREIGN KEY (reminder_id) REFERENCES reminder.reminder(reminder_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY activity.reminder_interactions
    ADD CONSTRAINT "FK_a7ea67061de2bd1fac0a5622d4e" FOREIGN KEY (reminder_occurrence_id) REFERENCES reminder.reminder_occurrences(occurrence_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY activity.activity_plans
    ADD CONSTRAINT "FK_aadfd4aed7d2084a9cbc686e4b9" FOREIGN KEY (created_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY activity.activity_logs
    ADD CONSTRAINT "FK_c2b7513dac0c3852af2a193fe8a" FOREIGN KEY (template_id) REFERENCES activity.activity_templates(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY activity.activity_plans
    ADD CONSTRAINT "FK_c4c4a552f6117c38589085d3dda" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY activity.reminder_interactions
    ADD CONSTRAINT "FK_d1e35c0326cbf55baabe541f3b0" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY activity.activity_logs
    ADD CONSTRAINT "FK_ea23b846d1a6b32f07429dbbbc4" FOREIGN KEY (activity_plan_id) REFERENCES activity.activity_plans(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY activity.activity_reminder_links
    ADD CONSTRAINT "FK_eeaf5cd913c040aee28ec5d1017" FOREIGN KEY (activity_plan_id) REFERENCES activity.activity_plans(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY activity.activity_logs
    ADD CONSTRAINT "FK_f5d6586019b46d5de2cc89354ca" FOREIGN KEY (recorded_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

    // ── auth ──

      `ALTER TABLE ONLY auth.user_verification_tokens
    ADD CONSTRAINT "FK_0dbaa0aceff08b07a06e3a472d1" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY auth.user_sessions
    ADD CONSTRAINT "FK_e9658e959c490b0a634dfc54783" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

    // ── communication ──

      `ALTER TABLE ONLY communication.conversation_participants
    ADD CONSTRAINT "FK_1559e8a16b828f2e836a2312800" FOREIGN KEY (conversation_id) REFERENCES communication.chat_conversations(conversation_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY communication.conversation_participants
    ADD CONSTRAINT "FK_377d4041a495b81ee1a85ae026f" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY communication.chat_messages
    ADD CONSTRAINT "FK_3d623662d4ee1219b23cf61e649" FOREIGN KEY (conversation_id) REFERENCES communication.chat_conversations(conversation_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY communication.chat_messages
    ADD CONSTRAINT "FK_9e5fc47ecb06d4d7b84633b1718" FOREIGN KEY (sender_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

    // ── content ──

      `ALTER TABLE ONLY content.content_action_slot
    ADD CONSTRAINT "FK_02e69735fbc393ba1dbbae02c1a" FOREIGN KEY (fallback_action_id) REFERENCES content.content_action(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_article_condition
    ADD CONSTRAINT "FK_0431f21ec1acf1fadc13462ee2b" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_source
    ADD CONSTRAINT "FK_0478695bdcd35ba13ee3b6f14e8" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_topic
    ADD CONSTRAINT "FK_086ec85eafeee246a58b0094714" FOREIGN KEY (topic_id) REFERENCES content.content_topic(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_topic
    ADD CONSTRAINT "FK_0ed91c2b41de7032c354345a406" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_product
    ADD CONSTRAINT "FK_0f762f801aef3e26d6ca3f15994" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_health_goal
    ADD CONSTRAINT "FK_1d151f89b689c52117be0973361" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article
    ADD CONSTRAINT "FK_28fcd8703732ab3f2e9594b4c33" FOREIGN KEY (author_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_action_slot
    ADD CONSTRAINT "FK_3efe49bbf7468caed12520c3429" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_treatment_stage
    ADD CONSTRAINT "FK_41a7ac74d7f6aff277f7c1a9832" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_health_goal
    ADD CONSTRAINT "FK_46d7880f73e340afc47c9e1253e" FOREIGN KEY (health_goal_id) REFERENCES content.content_health_goal(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_interaction
    ADD CONSTRAINT "FK_493bd714eb11915a62c501e0814" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_journey_progress
    ADD CONSTRAINT "FK_49f2ed3fe9f10af811e437d85eb" FOREIGN KEY (enrollment_id) REFERENCES content.content_journey_enrollment(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_journey_step
    ADD CONSTRAINT "FK_5faaed57095d1be8a3fe52d112c" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_interaction
    ADD CONSTRAINT "FK_6bd589ff4d041a1877533fb2c32" FOREIGN KEY (slot_id) REFERENCES content.content_action_slot(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_interaction
    ADD CONSTRAINT "FK_6d6340777b36444d9c4970ac8b9" FOREIGN KEY (enrollment_id) REFERENCES content.content_journey_enrollment(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_journey
    ADD CONSTRAINT "FK_79531b1baa55615c4991ce57e8b" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_interaction
    ADD CONSTRAINT "FK_7b2676791a99ad053eaeca24c06" FOREIGN KEY (campaign_id) REFERENCES content.content_campaign(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_journey_enrollment
    ADD CONSTRAINT "FK_7cc698f321e905ab08f6f1103e1" FOREIGN KEY (journey_id) REFERENCES content.content_journey(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_tag
    ADD CONSTRAINT "FK_83feb784a5b596aeb4e3c62a38c" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_product
    ADD CONSTRAINT "FK_854b35be201d5709169a63eac8b" FOREIGN KEY (slot_id) REFERENCES content.content_action_slot(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_journey
    ADD CONSTRAINT "FK_89363cdb4a50d28c00434414132" FOREIGN KEY (journey_id) REFERENCES content.content_journey(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_user_preference
    ADD CONSTRAINT "FK_89e6913bdf774931e4fa7690593" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_symptom
    ADD CONSTRAINT "FK_8e34a6c05d935eafc29f4d2c7be" FOREIGN KEY (symptom_id) REFERENCES public.symptoms(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article
    ADD CONSTRAINT "FK_8f566738d840ff7e42847c1e1d5" FOREIGN KEY (segment_id) REFERENCES content.content_segment(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_article_tag
    ADD CONSTRAINT "FK_9551d25f51a59fd7a6593df7793" FOREIGN KEY (tag_id) REFERENCES content.content_tag(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article
    ADD CONSTRAINT "FK_9840516d68f9c9146a6fe43ef9b" FOREIGN KEY (main_topic_id) REFERENCES content.content_topic(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_user_settings
    ADD CONSTRAINT "FK_9e2304eb3822f4be5d166189531" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_action_slot
    ADD CONSTRAINT "FK_b11a250f43ee552d6e3c0ada6c0" FOREIGN KEY (action_id) REFERENCES content.content_action(id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY content.content_article_treatment_stage
    ADD CONSTRAINT "FK_b445e455294fc638a326e12c33f" FOREIGN KEY (stage_id) REFERENCES content.content_treatment_stage(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_interaction
    ADD CONSTRAINT "FK_b51e4291a9fb0e7518e5ae56bc6" FOREIGN KEY (step_id) REFERENCES content.content_journey_step(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_article_symptom
    ADD CONSTRAINT "FK_b57506da32077eec0d621893048" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_journey_step
    ADD CONSTRAINT "FK_bf5ed5ba5ee17112599dbce39a4" FOREIGN KEY (journey_id) REFERENCES content.content_journey(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_article_medication
    ADD CONSTRAINT "FK_c154931d4db75c645a3ff8a5001" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_product
    ADD CONSTRAINT "FK_d093802a60b7fffb03a1ac3c978" FOREIGN KEY (medication_id) REFERENCES medication.medications(medication_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY content.content_campaign
    ADD CONSTRAINT "FK_d1255eeddc438a8a2082804bfa9" FOREIGN KEY (article_id) REFERENCES content.content_article(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_campaign
    ADD CONSTRAINT "FK_d37c75b5d2b8903a03baa556e6e" FOREIGN KEY (cta_action_id) REFERENCES content.content_action(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_journey_progress
    ADD CONSTRAINT "FK_e3854ac9d160c2ddf151f429c28" FOREIGN KEY (step_id) REFERENCES content.content_journey_step(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY content.content_campaign
    ADD CONSTRAINT "FK_e4ecbc28f0ae3f4eee09169e956" FOREIGN KEY (segment_id) REFERENCES content.content_segment(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_topic
    ADD CONSTRAINT "FK_f97c6800cbd498bf853c6f16824" FOREIGN KEY (parent_id) REFERENCES content.content_topic(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY content.content_article_medication
    ADD CONSTRAINT "FK_fa3f1978e3c38fc47f27227a088" FOREIGN KEY (medication_id) REFERENCES medication.medications(medication_id) ON DELETE CASCADE;`,

    // ── measurement ──

      `ALTER TABLE ONLY measurement.recipients
    ADD CONSTRAINT "FK_0c507922ddbb522dfe99080d74b" FOREIGN KEY (owner_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY measurement.plans
    ADD CONSTRAINT "FK_0e1f70a9288ad4c73c4eb82768e" FOREIGN KEY (created_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY measurement.records
    ADD CONSTRAINT "FK_2322544d9ec92248fae70beaa93" FOREIGN KEY (measurement_plan_id) REFERENCES measurement.plans(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY measurement.records
    ADD CONSTRAINT "FK_2c34ace8729f73696a05331fae1" FOREIGN KEY (entered_unit_code) REFERENCES measurement.units(code) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY measurement.plans
    ADD CONSTRAINT "FK_33c647e162dbf32158360c3e4e5" FOREIGN KEY (measurement_definition_id) REFERENCES measurement.definitions(id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY measurement.records
    ADD CONSTRAINT "FK_4d37c01a04a14acc6d305e64d2a" FOREIGN KEY (recorded_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY measurement.records
    ADD CONSTRAINT "FK_816c2a068c4cacca66e4789cc65" FOREIGN KEY (normalized_unit_code) REFERENCES measurement.units(code) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY measurement.plans
    ADD CONSTRAINT "FK_8a0ecceb2801572f6a243510a1d" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY measurement.record_components
    ADD CONSTRAINT "FK_9b719891e66e83ece119fc0b59c" FOREIGN KEY (measurement_record_id) REFERENCES measurement.records(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY measurement.records
    ADD CONSTRAINT "FK_9eb9b55311acc8c660de4916e7a" FOREIGN KEY (measurement_definition_id) REFERENCES measurement.definitions(id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY measurement.plans
    ADD CONSTRAINT "FK_acb5bb778994718ee6b400c45e7" FOREIGN KEY (selected_unit_code) REFERENCES measurement.units(code) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY measurement.records
    ADD CONSTRAINT "FK_b99e37224590bc914b604e98c3e" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY measurement.recipients
    ADD CONSTRAINT "FK_e50f6eacc5b2a353ded97c1a886" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE SET NULL;`,

    // ── medication ──

      `ALTER TABLE ONLY medication.medication_adherence
    ADD CONSTRAINT "FK_2f5449f0d302e0c0f877bc8dcac" FOREIGN KEY (patient_medication_id) REFERENCES medication.patient_medications(patient_medication_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY medication.medication_streak
    ADD CONSTRAINT "FK_3c11631664134ce888dc2264005" FOREIGN KEY (patient_medication_id) REFERENCES medication.patient_medications(patient_medication_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY medication.medication_inventory
    ADD CONSTRAINT "FK_3de27c3cdf889a6e933b35bbf95" FOREIGN KEY (patient_medication_id) REFERENCES medication.patient_medications(patient_medication_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY medication.medication_adherence
    ADD CONSTRAINT "FK_56a6969141ca9c8044ee962c844" FOREIGN KEY (medication_plan_id) REFERENCES medication.medication_plans(plan_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY medication.medication_intake_logs
    ADD CONSTRAINT "FK_570a6da7ee5f4eb8800b792b5cc" FOREIGN KEY (patient_medication_id) REFERENCES medication.patient_medications(patient_medication_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY medication.medication_catalog
    ADD CONSTRAINT "FK_67f581a6016c926734d9944520e" FOREIGN KEY (category_id) REFERENCES medication.medication_categories(category_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY medication.medications
    ADD CONSTRAINT "FK_7d1cc564006336f7f69736ec7df" FOREIGN KEY (category_id) REFERENCES medication.medication_categories(category_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY medication.medication_intake_logs
    ADD CONSTRAINT "FK_90baf7f4788d367ed501d0aedca" FOREIGN KEY (medication_plan_id) REFERENCES medication.medication_plans(plan_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY medication.medication_plans
    ADD CONSTRAINT "FK_a928d160783f847da7e3bbe7593" FOREIGN KEY (patient_medication_id) REFERENCES medication.patient_medications(patient_medication_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY medication.patient_medications
    ADD CONSTRAINT "FK_c8af234be84925fb65345f93afa" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY medication.patient_medications
    ADD CONSTRAINT "FK_e103aec795e631c78a18d7cb43b" FOREIGN KEY (medication_id) REFERENCES medication.medications(medication_id) ON DELETE RESTRICT;`,

    // ── notification ──

      `ALTER TABLE ONLY notification.notification_preferences
    ADD CONSTRAINT "FK_64c90edc7310c6be7c10c96f675" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY notification.notifications
    ADD CONSTRAINT "FK_76ec29d7094708367ebce4e596b" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY notification.notification_attempts
    ADD CONSTRAINT "FK_801d3906f69e003753ba0060eca" FOREIGN KEY (reminder_id) REFERENCES reminder.reminder(reminder_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY notification.notification_attempts
    ADD CONSTRAINT "FK_916418b89adf9e13c4245e2d568" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY notification.notifications
    ADD CONSTRAINT "FK_9a8a82462cab47c73d25f49261f" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY notification.notifications
    ADD CONSTRAINT "FK_e37d0438b1fffd0f210df30b271" FOREIGN KEY (template_id) REFERENCES notification.notification_templates(template_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY notification.notification_attempts
    ADD CONSTRAINT "FK_e68ad1df80d5ae0c1378753b54c" FOREIGN KEY (notification_id) REFERENCES notification.notifications(notification_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY notification.notification_attempts
    ADD CONSTRAINT "FK_e84edef23cae66100ee9ee8d140" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY notification.notification_attempts
    ADD CONSTRAINT "FK_ea8acf630f52dcf6f93b461178e" FOREIGN KEY (reminder_occurrence_id) REFERENCES reminder.reminder_occurrences(occurrence_id) ON DELETE SET NULL;`,

    // ── pharmacy ──

      `ALTER TABLE ONLY pharmacy.pharmacy_inventory
    ADD CONSTRAINT "FK_0cde3ce79545545d508be6f371b" FOREIGN KEY (branch_id) REFERENCES pharmacy.pharmacy_branches(branch_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY pharmacy.pharmacy_inventory
    ADD CONSTRAINT "FK_1b51bf42d661dd1717ae7f24a8b" FOREIGN KEY (medication_id) REFERENCES medication.medications(medication_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY pharmacy.refill_requests
    ADD CONSTRAINT "FK_1ef4a18044df9379d1c349c9bcd" FOREIGN KEY (patient_medication_id) REFERENCES medication.patient_medications(patient_medication_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY pharmacy.pharmacy_branches
    ADD CONSTRAINT "FK_2acc1f6519a870e9fa039b74826" FOREIGN KEY (pharmacy_id) REFERENCES pharmacy.pharmacies(pharmacy_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY pharmacy.pharmacies
    ADD CONSTRAINT "FK_397e465d9a72fa00b7c35515531" FOREIGN KEY (owner_pharmacist_id) REFERENCES user_profiles.pharmacists(pharmacist_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY pharmacy.refill_requests
    ADD CONSTRAINT "FK_a1a885c578c172d6dcc3bf0b62e" FOREIGN KEY (pharmacy_id) REFERENCES pharmacy.pharmacies(pharmacy_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY pharmacy.pharmacy_inventory
    ADD CONSTRAINT "FK_c341a55f5dc2e75b01044269fa8" FOREIGN KEY (pharmacy_id) REFERENCES pharmacy.pharmacies(pharmacy_id) ON DELETE RESTRICT;`,

    // ── prescription ──

      `ALTER TABLE ONLY prescription.prescriptions
    ADD CONSTRAINT "FK_353541fc72a67127012dc5e3329" FOREIGN KEY (pharmacy_id) REFERENCES pharmacy.pharmacies(pharmacy_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY prescription.prescriptions
    ADD CONSTRAINT "FK_5b7ef23f1f22a6895711710727a" FOREIGN KEY (refill_request_id) REFERENCES pharmacy.refill_requests(id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY prescription.prescriptions
    ADD CONSTRAINT "FK_9389db557647131856661f7d7b5" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY prescription.prescription_items
    ADD CONSTRAINT "FK_a603d92d4a8459db5fbe45a4aea" FOREIGN KEY (prescription_id) REFERENCES prescription.prescriptions(prescription_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY prescription.prescriptions
    ADD CONSTRAINT "FK_d53fb91e2523eb6d5d38ccb65b7" FOREIGN KEY (pharmacist_id) REFERENCES user_profiles.pharmacists(pharmacist_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY prescription.prescription_items
    ADD CONSTRAINT "FK_dcb2e6ee4fcd4f07516ea88758d" FOREIGN KEY (medication_id) REFERENCES medication.medications(medication_id) ON DELETE RESTRICT;`,

    // ── public ──

      `ALTER TABLE ONLY public.symptom_aliases
    ADD CONSTRAINT "FK_20622c18e4744d0160efc6197d3" FOREIGN KEY ("symptomId") REFERENCES public.symptoms(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY public.drug_interactions
    ADD CONSTRAINT "FK_2a757e42757628106343fb45a1f" FOREIGN KEY (medication_a_id) REFERENCES medication.medications(medication_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY public.symptoms
    ADD CONSTRAINT "FK_55b593ccf919c6e1c9356a64e81" FOREIGN KEY ("categoryId") REFERENCES public.symptom_categories(id);`,

      `ALTER TABLE ONLY public.drug_interactions
    ADD CONSTRAINT "FK_81928f7d90d639c364493ddc17a" FOREIGN KEY (medication_b_id) REFERENCES medication.medications(medication_id) ON DELETE CASCADE;`,

    // ── reminder ──

      `ALTER TABLE ONLY reminder.reminder_occurrences
    ADD CONSTRAINT "FK_293041b503d5f4ad7bba56a5d7f" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY reminder.reminder_occurrences
    ADD CONSTRAINT "FK_49232669a0e7ba3b033d1ff0629" FOREIGN KEY (reminder_id) REFERENCES reminder.reminder(reminder_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY reminder.reminder_occurrences
    ADD CONSTRAINT "FK_7a0f0b56a359e7086b2c654e10b" FOREIGN KEY (actioned_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY reminder.reminder_execution
    ADD CONSTRAINT "FK_a0e9ca5c0e6ec30180c42df3dcb" FOREIGN KEY (occurrence_id) REFERENCES reminder.reminder_occurrences(occurrence_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY reminder.reminder
    ADD CONSTRAINT "FK_a31546c4b3b1ae2590828d028c8" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY reminder.reminder
    ADD CONSTRAINT "FK_ef69f50e7da238a413e2faf820d" FOREIGN KEY (created_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY reminder.reminder_execution
    ADD CONSTRAINT "FK_f2b96e52e1773056c861d42ac8e" FOREIGN KEY (reminder_id) REFERENCES reminder.reminder(reminder_id) ON DELETE RESTRICT;`,

    // ── routine ──

      `ALTER TABLE ONLY routine.tasks
    ADD CONSTRAINT "FK_329f906ec2d1d2286a2ee873813" FOREIGN KEY (completed_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY routine.routines
    ADD CONSTRAINT "FK_46bf79e0d22773faf81fd832aac" FOREIGN KEY (owner_user_id) REFERENCES auth.users(user_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY routine.routines
    ADD CONSTRAINT "FK_7ab5bab8105529e1e0b12f3ea66" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY routine.tasks
    ADD CONSTRAINT "FK_a2a498dd0eeca44c5deac2aa927" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY routine.items
    ADD CONSTRAINT "FK_a36b8b63d5248a5bb22f18b2aec" FOREIGN KEY (block_id) REFERENCES routine.blocks(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY routine.tasks
    ADD CONSTRAINT "FK_acdf4e69bc254d5252911e8face" FOREIGN KEY (routine_id) REFERENCES routine.routines(id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY routine.blocks
    ADD CONSTRAINT "FK_e087e7512a17a5bcab2b25a1687" FOREIGN KEY (routine_id) REFERENCES routine.routines(id) ON DELETE CASCADE;`,

    // ── symptom ──

      `ALTER TABLE ONLY symptom.symptom_reminder_links
    ADD CONSTRAINT "FK_21eda2541e91562b4626f5c42ac" FOREIGN KEY (reminder_id) REFERENCES reminder.reminder(reminder_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY symptom.symptom_log_items
    ADD CONSTRAINT "FK_67f994dcd3281ccec39cc631808" FOREIGN KEY (log_id) REFERENCES symptom.symptom_logs(log_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY symptom.symptom_plans
    ADD CONSTRAINT "FK_6c3589bd8d347612a06f26f038c" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY symptom.symptom_plans
    ADD CONSTRAINT "FK_6d3abba73ab781e597f7f14c11b" FOREIGN KEY (created_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY symptom.symptom_logs
    ADD CONSTRAINT "FK_7630fb92f1bba9640a0f3b3c1d8" FOREIGN KEY (recorded_by_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY symptom.symptom_log_items
    ADD CONSTRAINT "FK_79628359fe2a36a6d7b761abcce" FOREIGN KEY (symptom_id) REFERENCES public.symptoms(id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY symptom.symptom_reminder_links
    ADD CONSTRAINT "FK_88c8ac4f61e02caf8e6c3414198" FOREIGN KEY (plan_id) REFERENCES symptom.symptom_plans(plan_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY symptom.symptom_plan_items
    ADD CONSTRAINT "FK_cc6bf83b3419a15f4bc6a2422f3" FOREIGN KEY (plan_id) REFERENCES symptom.symptom_plans(plan_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY symptom.symptom_logs
    ADD CONSTRAINT "FK_e5ffef7243d470f0fcd44bd0f3f" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY symptom.symptom_plan_items
    ADD CONSTRAINT "FK_e7734f3a13b1011c108f6d001c4" FOREIGN KEY (symptom_id) REFERENCES public.symptoms(id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY symptom.symptom_logs
    ADD CONSTRAINT "FK_fdc432d5c8da7805cf7786336a5" FOREIGN KEY (plan_id) REFERENCES symptom.symptom_plans(plan_id) ON DELETE RESTRICT;`,

    // ── tracking ──

      `ALTER TABLE ONLY tracking.patient_health_logs
    ADD CONSTRAINT "FK_1dbf7ac15b8254825cf2838acf2" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY tracking.patient_vitals
    ADD CONSTRAINT "FK_5877a715e3a4b99d9ec3cccd977" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY tracking.patient_symptoms
    ADD CONSTRAINT "FK_ebf44c1cafc32836e54ead094b2" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE;`,

    // ── user_profiles ──

      `ALTER TABLE ONLY user_profiles.patient_caregiver_audit_logs
    ADD CONSTRAINT "FK_23d4bd8aa1665436348d48fd835" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY user_profiles.pharmacists
    ADD CONSTRAINT "FK_3758468f7a628abd125fc0ee40d" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY user_profiles.patient_caregiver_audit_logs
    ADD CONSTRAINT "FK_497a93a09adfc19f918f5b79318" FOREIGN KEY (performed_by) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY user_profiles.pharmacists
    ADD CONSTRAINT "FK_51d11e5e9f13e0916c647788480" FOREIGN KEY (pharmacy_id) REFERENCES pharmacy.pharmacies(pharmacy_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY user_profiles.caregivers
    ADD CONSTRAINT "FK_655a3051fc7e8ba600f9edf1f3e" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY user_profiles.patient_caregivers
    ADD CONSTRAINT "FK_7124478fa3e222d5ff792c480d3" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE;`,

      `ALTER TABLE ONLY user_profiles.patients
    ADD CONSTRAINT "FK_7fe1518dc780fd777669b5cb7a0" FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY user_profiles.patient_caregiver_audit_logs
    ADD CONSTRAINT "FK_89e77097629e3324d5861436ed5" FOREIGN KEY (caregiver_id) REFERENCES user_profiles.caregivers(caregiver_id) ON DELETE SET NULL;`,

      `ALTER TABLE ONLY user_profiles.caregiver_invites
    ADD CONSTRAINT "FK_93f8988fcc607fcb56fb3a4b597" FOREIGN KEY (patient_id) REFERENCES user_profiles.patients(patient_id) ON DELETE RESTRICT;`,

      `ALTER TABLE ONLY user_profiles.patient_caregivers
    ADD CONSTRAINT "FK_ed6ad511bbeace7e547f221f1b0" FOREIGN KEY (caregiver_id) REFERENCES user_profiles.caregivers(caregiver_id) ON DELETE CASCADE;`,

  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const statement of SchemaBaseline1716000000000.STATEMENTS) {
      await queryRunner.query(statement);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // No-op on purpose: the baseline is the floor of the chain, and dropping it
    // would destroy every table the platform owns. Same policy as
    // BootstrapSchemasAndExtensions1000000000000 (no DROP in down()).
  }
}
