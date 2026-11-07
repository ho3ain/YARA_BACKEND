import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sprint 1 — Shared Service & Case Management Core + Pharmacist Services.
 *
 * ADDITIVE ONLY: two new schemas, new tables, new permission codes and ONE
 * product-decided service_type row. No existing table is altered, dropped or
 * rewritten; legacy Support/Doctor conversations keep their own tables.
 *
 * Product decisions NOT invented here (must arrive via the admin API):
 *   tariff amount/currency/commission, SLA minutes/priority tiers, safety and
 *   emergency notice text, follow-up/file limits, consent TTL, provider
 *   availability and settlement rules. An absent policy fails closed.
 *
 * RLS is a SECOND layer: application-level AccessPolicyService remains the
 * primary boundary. Policies read the transaction-bound `app.user_id` set by
 * RlsContextService; the named `pharmacist-ops` context serves background
 * jobs only. Table owners/superusers bypass RLS in Postgres by design — the
 * application authorization layer is never optional.
 */
export class PharmacistServicesSprint11799900002000 implements MigrationInterface {
  name = 'PharmacistServicesSprint11799900002000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS service_case`);
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS pharmacist_services`);

    // ---------------------------------------------------------------- catalog
    await queryRunner.query(`
      CREATE TABLE service_case.service_types (
        service_type_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        domain varchar(50) NOT NULL,
        key varchar(80) NOT NULL,
        name_fa varchar(200) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        active boolean NOT NULL DEFAULT false,
        form_schema_id uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_service_types_domain_key_version UNIQUE (domain, key, version)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_service_types_one_active ON service_case.service_types (domain, key) WHERE active = true`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.case_form_schemas (
        form_schema_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        domain varchar(50) NOT NULL,
        key varchar(80) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        schema jsonb NOT NULL DEFAULT '{}'::jsonb,
        active boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_case_form_schemas_domain_key_version UNIQUE (domain, key, version)
      )`);
    await queryRunner.query(`
      CREATE TABLE service_case.service_topics (
        topic_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        domain varchar(50) NOT NULL,
        key varchar(80) NOT NULL,
        name_fa varchar(200) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        parent_topic_id uuid REFERENCES service_case.service_topics(topic_id) ON DELETE RESTRICT,
        group_key varchar(80),
        sort_order int NOT NULL DEFAULT 0,
        form_schema_id uuid REFERENCES service_case.case_form_schemas(form_schema_id) ON DELETE SET NULL,
        out_of_scope boolean NOT NULL DEFAULT false,
        active boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_service_topics_domain_key_version UNIQUE (domain, key, version)
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_service_topics_domain_active_sort ON service_case.service_topics (domain, active, sort_order)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_service_topics_one_active ON service_case.service_topics (domain, key) WHERE active = true`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.service_intents (
        intent_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        domain varchar(50) NOT NULL,
        key varchar(80) NOT NULL,
        name_fa varchar(200) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        group_key varchar(80),
        sort_order int NOT NULL DEFAULT 0,
        form_schema_id uuid REFERENCES service_case.case_form_schemas(form_schema_id) ON DELETE SET NULL,
        requires_review boolean NOT NULL DEFAULT false,
        active boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_service_intents_domain_key_version UNIQUE (domain, key, version)
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_service_intents_domain_active_sort ON service_case.service_intents (domain, active, sort_order)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_service_intents_one_active ON service_case.service_intents (domain, key) WHERE active = true`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.pricing_configs (
        pricing_config_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        service_type_id uuid NOT NULL REFERENCES service_case.service_types(service_type_id) ON DELETE RESTRICT,
        version int NOT NULL CHECK (version > 0),
        amount_minor bigint NOT NULL CHECK (amount_minor > 0),
        currency varchar(8) NOT NULL,
        commission_bps int NOT NULL CHECK (commission_bps >= 0 AND commission_bps <= 10000),
        active boolean NOT NULL DEFAULT false,
        effective_from timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_pricing_configs_type_version UNIQUE (service_type_id, version)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_pricing_configs_one_active ON service_case.pricing_configs (service_type_id) WHERE active = true`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.sla_policies (
        sla_policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        service_type_id uuid NOT NULL REFERENCES service_case.service_types(service_type_id) ON DELETE RESTRICT,
        priority varchar(24) NOT NULL DEFAULT 'standard',
        version int NOT NULL CHECK (version > 0),
        acceptance_due_minutes int NOT NULL,
        first_response_due_minutes int NOT NULL,
        final_answer_due_minutes int NOT NULL,
        patient_reply_due_minutes int NOT NULL,
        warning_minutes int NOT NULL,
        active boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_sla_policies_type_priority_version UNIQUE (service_type_id, priority, version),
        CONSTRAINT CHK_sla_minutes_positive CHECK (acceptance_due_minutes > 0 AND first_response_due_minutes > 0 AND final_answer_due_minutes > 0 AND patient_reply_due_minutes > 0 AND warning_minutes >= 0)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_sla_policies_one_active ON service_case.sla_policies (service_type_id, priority) WHERE active = true`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.service_policies (
        policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        domain varchar(50) NOT NULL,
        key varchar(80) NOT NULL,
        version int NOT NULL CHECK (version > 0),
        config jsonb NOT NULL DEFAULT '{}'::jsonb,
        active boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_service_policies_domain_key_version UNIQUE (domain, key, version)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_service_policies_one_active ON service_case.service_policies (domain, key) WHERE active = true`,
    );

    // ------------------------------------------------------------------ cases
    await queryRunner.query(`
      CREATE TABLE service_case.service_cases (
        case_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_number varchar(40) NOT NULL,
        domain varchar(50) NOT NULL,
        service_type_id uuid NOT NULL REFERENCES service_case.service_types(service_type_id) ON DELETE RESTRICT,
        service_type_key varchar(80) NOT NULL,
        service_type_version int NOT NULL,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        patient_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        topic_id uuid REFERENCES service_case.service_topics(topic_id) ON DELETE RESTRICT,
        intent_id uuid REFERENCES service_case.service_intents(intent_id) ON DELETE RESTRICT,
        catalog_snapshot jsonb,
        question_encrypted text,
        form_schema_id uuid REFERENCES service_case.case_form_schemas(form_schema_id) ON DELETE RESTRICT,
        form_schema_version int,
        priority varchar(24) NOT NULL DEFAULT 'standard',
        status varchar(30) NOT NULL DEFAULT 'draft',
        assigned_provider_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        conversation_id uuid,
        price_snapshot jsonb,
        payment_id uuid,
        sla_policy_id uuid REFERENCES service_case.sla_policies(sla_policy_id) ON DELETE RESTRICT,
        acceptance_due_at timestamptz,
        first_response_due_at timestamptz,
        final_answer_due_at timestamptz,
        patient_reply_due_at timestamptz,
        sla_warning_at timestamptz,
        sla_breached_at timestamptz,
        first_response_at timestamptz,
        submitted_at timestamptz,
        accepted_at timestamptz,
        resolved_at timestamptz,
        completed_at timestamptz,
        cancelled_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        cancellation_reason varchar(200),
        referral_id uuid,
        final_answer_message_id uuid,
        follow_up_count int NOT NULL DEFAULT 0,
        version int NOT NULL DEFAULT 0 CHECK (version >= 0),
        create_dedupe_key varchar(255),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_service_cases_number UNIQUE (case_number),
        CONSTRAINT CHK_service_cases_status CHECK (status IN ('draft','awaiting_payment','submitted','awaiting_assignment','accepted','awaiting_patient','in_consultation','referred','answered','completed','cancelled','refunded'))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_service_cases_create_dedupe ON service_case.service_cases (owner_user_id, create_dedupe_key) WHERE create_dedupe_key IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_service_cases_owner_created ON service_case.service_cases (owner_user_id, created_at DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_service_cases_assignment_queue ON service_case.service_cases (domain, status, priority, created_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_service_cases_provider_status ON service_case.service_cases (assigned_provider_user_id, status)`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.case_answers (
        answer_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        field_key varchar(80) NOT NULL,
        value_encrypted text NOT NULL,
        schema_version int NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_case_answers_case_key UNIQUE (case_id, field_key)
      )`);
    await queryRunner.query(`
      CREATE TABLE service_case.workflow_transitions (
        transition_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        from_status varchar(30) NOT NULL,
        to_status varchar(30) NOT NULL,
        actor_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actor_kind varchar(20) NOT NULL,
        reason varchar(200),
        correlation_id varchar(64),
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_workflow_transitions_case_at ON service_case.workflow_transitions (case_id, created_at)`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.case_timeline (
        timeline_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        event_type varchar(80) NOT NULL,
        actor_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        from_status varchar(30),
        to_status varchar(30),
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_case_timeline_case_at ON service_case.case_timeline (case_id, created_at)`,
    );

    // ---------------------------------------------------------- conversations
    await queryRunner.query(`
      CREATE TABLE service_case.conversations (
        conversation_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL UNIQUE REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        status varchar(30) NOT NULL DEFAULT 'open',
        last_message_seq int NOT NULL DEFAULT 0 CHECK (last_message_seq >= 0),
        version int NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(`
      CREATE TABLE service_case.messages (
        message_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        conversation_id uuid NOT NULL REFERENCES service_case.conversations(conversation_id) ON DELETE RESTRICT,
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        sender_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        sender_role varchar(20) NOT NULL,
        message_type varchar(40) NOT NULL,
        content_encrypted text NOT NULL,
        conversation_seq int NOT NULL CHECK (conversation_seq > 0),
        dedupe_key varchar(128),
        read_at timestamptz,
        edited_at timestamptz,
        deleted_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_messages_seq UNIQUE (conversation_id, conversation_seq),
        CONSTRAINT CHK_messages_role CHECK (sender_role IN ('patient','pharmacist','admin','system')),
        CONSTRAINT CHK_messages_type CHECK (message_type IN ('text','system','additional_information_request','patient_reply','final_answer','referral'))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_messages_dedupe ON service_case.messages (conversation_id, dedupe_key) WHERE dedupe_key IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_messages_conversation_seq ON service_case.messages (conversation_id, conversation_seq)`,
    );

    // ------------------------------------------------------------ attachments
    await queryRunner.query(`
      CREATE TABLE service_case.attachments (
        attachment_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        message_id uuid REFERENCES service_case.messages(message_id) ON DELETE SET NULL,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        storage_key varchar(255) NOT NULL,
        detected_mime_type varchar(100) NOT NULL,
        declared_mime_type varchar(100) NOT NULL,
        size_bytes int NOT NULL CHECK (size_bytes > 0),
        sha256 varchar(64) NOT NULL,
        dedupe_key varchar(128),
        scan_status varchar(30) NOT NULL DEFAULT 'not_available',
        deleted_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_attachments_storage_key UNIQUE (storage_key)
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_attachments_case ON service_case.attachments (case_id)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_attachments_dedupe ON service_case.attachments (case_id, dedupe_key) WHERE dedupe_key IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.service_cases ADD CONSTRAINT FK_service_cases_conversation FOREIGN KEY (conversation_id) REFERENCES service_case.conversations(conversation_id) ON DELETE RESTRICT`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.service_cases ADD CONSTRAINT FK_service_cases_final_answer FOREIGN KEY (final_answer_message_id) REFERENCES service_case.messages(message_id) ON DELETE RESTRICT`,
    );

    // ---------------------------------------------- consents/referral/feedback
    await queryRunner.query(`
      CREATE TABLE service_case.case_consents (
        consent_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        patient_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        purpose varchar(80) NOT NULL,
        scopes text[] NOT NULL,
        policy_version varchar(40) NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'granted',
        granted_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        revoked_at timestamptz,
        revoked_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_case_consents_expiry CHECK (expires_at > granted_at)
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_case_consents_case_status ON service_case.case_consents (case_id, status)`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.case_referrals (
        referral_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        actor_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        target_domain varchar(50) NOT NULL,
        reason varchar(200) NOT NULL,
        permitted_data jsonb NOT NULL DEFAULT '{}'::jsonb,
        policy_version varchar(40) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_case_referrals_case ON service_case.case_referrals (case_id)`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.service_cases ADD CONSTRAINT FK_service_cases_referral FOREIGN KEY (referral_id) REFERENCES service_case.case_referrals(referral_id) ON DELETE RESTRICT`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.case_feedback (
        feedback_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        rating int NOT NULL CHECK (rating >= 1 AND rating <= 5),
        comment_encrypted text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_case_feedback_owner UNIQUE (case_id, owner_user_id)
      )`);

    // ------------------------------------------------------------- financial
    await queryRunner.query(`
      CREATE TABLE service_case.payments (
        payment_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL UNIQUE REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        owner_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        gateway varchar(50) NOT NULL,
        payment_reference varchar(128) NOT NULL,
        authority varchar(128),
        amount_minor bigint NOT NULL CHECK (amount_minor > 0),
        currency varchar(8) NOT NULL,
        commission_bps int NOT NULL,
        commission_minor bigint NOT NULL,
        provider_share_minor bigint NOT NULL,
        pricing_config_id uuid NOT NULL REFERENCES service_case.pricing_configs(pricing_config_id) ON DELETE RESTRICT,
        pricing_version int NOT NULL,
        status varchar(30) NOT NULL DEFAULT 'initiated',
        transaction_reference varchar(128),
        verified_at timestamptz,
        failed_at timestamptz,
        last_error_code varchar(200),
        verification_attempts int NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_payments_reference UNIQUE (gateway, payment_reference),
        CONSTRAINT CHK_payments_status CHECK (status IN ('initiated','pending_reconciliation','verified','failed','refunded')),
        CONSTRAINT CHK_payments_share CHECK (provider_share_minor >= 0 AND commission_minor >= 0 AND amount_minor = provider_share_minor + commission_minor)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_payments_authority ON service_case.payments (gateway, authority) WHERE authority IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE service_case.service_cases ADD CONSTRAINT FK_service_cases_payment FOREIGN KEY (payment_id) REFERENCES service_case.payments(payment_id) ON DELETE RESTRICT`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.refunds (
        refund_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        payment_id uuid NOT NULL REFERENCES service_case.payments(payment_id) ON DELETE RESTRICT,
        amount_minor bigint NOT NULL CHECK (amount_minor > 0),
        reason varchar(200) NOT NULL,
        idempotency_key varchar(128) NOT NULL,
        status varchar(30) NOT NULL DEFAULT 'requested',
        requested_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        transaction_reference varchar(128),
        last_error_code varchar(200),
        completed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_refunds_idempotency UNIQUE (case_id, idempotency_key),
        CONSTRAINT CHK_refunds_status CHECK (status IN ('requested','succeeded','failed'))
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_refunds_case ON service_case.refunds (case_id)`,
    );
    await queryRunner.query(`
      CREATE TABLE service_case.outbox_events (
        outbox_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        event_type varchar(100) NOT NULL,
        dedupe_key varchar(128) NOT NULL,
        CONSTRAINT UQ_outbox_events_dedupe UNIQUE (dedupe_key),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        recipient_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        status varchar(20) NOT NULL DEFAULT 'pending',
        attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        available_at timestamptz NOT NULL DEFAULT now(),
        sent_at timestamptz,
        last_error_code varchar(200),
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_outbox_status CHECK (status IN ('pending','sent','failed','dead'))
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_outbox_events_pending ON service_case.outbox_events (status, available_at)`,
    );

    // ------------------------------------------------------- pharmacist domain
    await queryRunner.query(`
      CREATE TABLE pharmacist_services.provider_profiles (
        provider_profile_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id uuid NOT NULL UNIQUE REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        pharmacist_id uuid NOT NULL UNIQUE REFERENCES user_profiles.pharmacists(pharmacist_id) ON DELETE RESTRICT,
        verification_status varchar(30) NOT NULL DEFAULT 'pending',
        accepting_cases boolean NOT NULL DEFAULT false,
        free_form_enabled boolean NOT NULL DEFAULT false,
        max_active_cases int NOT NULL CHECK (max_active_cases > 0),
        specialties text[] NOT NULL DEFAULT '{}'::text[],
        suspension_reason varchar(200),
        verified_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        verified_at timestamptz,
        last_assigned_at timestamptz,
        settlement_metadata jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_provider_verification CHECK (verification_status IN ('pending','verified','rejected','suspended'))
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_provider_profiles_eligibility ON pharmacist_services.provider_profiles (verification_status, accepting_cases)`,
    );
    await queryRunner.query(`
      CREATE TABLE pharmacist_services.credentials (
        credential_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_profile_id uuid NOT NULL REFERENCES pharmacist_services.provider_profiles(provider_profile_id) ON DELETE RESTRICT,
        credential_type varchar(80) NOT NULL,
        storage_key varchar(255) NOT NULL,
        mime_type varchar(100) NOT NULL,
        sha256 varchar(64) NOT NULL,
        verification_status varchar(30) NOT NULL DEFAULT 'pending',
        verified_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        verified_at timestamptz,
        rejection_reason varchar(200),
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_credentials_provider_status ON pharmacist_services.credentials (provider_profile_id, verification_status)`,
    );
    await queryRunner.query(`
      CREATE TABLE pharmacist_services.capabilities (
        capability_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_profile_id uuid NOT NULL REFERENCES pharmacist_services.provider_profiles(provider_profile_id) ON DELETE RESTRICT,
        topic_id uuid REFERENCES service_case.service_topics(topic_id) ON DELETE RESTRICT,
        intent_id uuid REFERENCES service_case.service_intents(intent_id) ON DELETE RESTRICT,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_capabilities_provider_topic_intent ON pharmacist_services.capabilities (provider_profile_id, COALESCE(topic_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(intent_id, '00000000-0000-0000-0000-000000000000'::uuid))`,
    );
    await queryRunner.query(`
      CREATE TABLE pharmacist_services.availability (
        availability_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_profile_id uuid NOT NULL REFERENCES pharmacist_services.provider_profiles(provider_profile_id) ON DELETE RESTRICT,
        weekday int NOT NULL CHECK (weekday >= 0 AND weekday <= 6),
        start_minute int NOT NULL,
        end_minute int NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_availability_minutes CHECK (start_minute >= 0 AND end_minute <= 1440 AND end_minute > start_minute)
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_availability_provider ON pharmacist_services.availability (provider_profile_id)`,
    );
    await queryRunner.query(`
      CREATE TABLE pharmacist_services.assignment_offers (
        offer_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        provider_profile_id uuid NOT NULL REFERENCES pharmacist_services.provider_profiles(provider_profile_id) ON DELETE RESTRICT,
        status varchar(30) NOT NULL DEFAULT 'offered',
        score int NOT NULL,
        selection_reason jsonb NOT NULL DEFAULT '{}'::jsonb,
        manual boolean NOT NULL DEFAULT false,
        rejection_reason varchar(200),
        expires_at timestamptz NOT NULL,
        resolved_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT CHK_assignment_offer_status CHECK (status IN ('offered','accepted','rejected','expired','superseded'))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX UQ_assignment_offers_active_case ON pharmacist_services.assignment_offers (case_id) WHERE status = 'offered'`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_assignment_offers_case_status ON pharmacist_services.assignment_offers (case_id, status)`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_assignment_offers_provider_status ON pharmacist_services.assignment_offers (provider_user_id, status)`,
    );
    await queryRunner.query(`
      CREATE TABLE pharmacist_services.assignment_attempts (
        attempt_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        case_id uuid NOT NULL REFERENCES service_case.service_cases(case_id) ON DELETE RESTRICT,
        provider_user_id uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        score int NOT NULL,
        eligible boolean NOT NULL,
        disqualification_code varchar(100),
        factors jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX IX_assignment_attempts_case ON pharmacist_services.assignment_attempts (case_id, created_at)`,
    );

    // -------------------------------------------------------------- RLS layer
    const actor = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
    const ops = `NULLIF(current_setting('app.rls_service', true), '') = 'pharmacist-ops'`;
    const tables = [
      'service_cases',
      'case_answers',
      'conversations',
      'messages',
      'attachments',
      'case_consents',
      'case_referrals',
      'case_feedback',
      'payments',
      'refunds',
      'outbox_events',
      'workflow_transitions',
      'case_timeline',
    ];
    for (const table of tables) {
      await queryRunner.query(
        `ALTER TABLE service_case.${table} ENABLE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `ALTER TABLE service_case.${table} FORCE ROW LEVEL SECURITY`,
      );
    }
    await queryRunner.query(`
      CREATE POLICY service_cases_actor_v1 ON service_case.service_cases
      FOR ALL USING (
        owner_user_id = ${actor} OR patient_user_id = ${actor}
        OR assigned_provider_user_id = ${actor} OR ${ops}
      ) WITH CHECK (
        owner_user_id = ${actor} OR ${ops}
      )`);
    // Child tables inherit the parent case decision; no cross-case IDOR path.
    for (const table of tables.filter((t) => t !== 'service_cases')) {
      await queryRunner.query(`
        CREATE POLICY ${table}_case_actor_v1 ON service_case.${table}
        FOR ALL USING (
          ${ops} OR EXISTS (
            SELECT 1 FROM service_case.service_cases c
            WHERE c.case_id = service_case.${table}.case_id
              AND (c.owner_user_id = ${actor} OR c.patient_user_id = ${actor}
                   OR c.assigned_provider_user_id = ${actor})
          )
        ) WITH CHECK (
          ${ops} OR EXISTS (
            SELECT 1 FROM service_case.service_cases c
            WHERE c.case_id = service_case.${table}.case_id
              AND (c.owner_user_id = ${actor} OR c.patient_user_id = ${actor}
                   OR c.assigned_provider_user_id = ${actor})
          )
        )`);
    }

    // --------------------------------------------- permissions + frozen config
    for (const [code, description] of [
      [
        'service_case.catalog.manage',
        'Manage service types, topics, intents, forms, pricing, SLA and policies',
      ],
      [
        'service_case.admin.manage',
        'Manage providers, assignment queue, problem cases and audit views',
      ],
      ['service_case.finance.manage', 'Manage refunds and financial reports'],
    ] as const) {
      await queryRunner.query(
        `INSERT INTO auth.permissions (code, description) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`,
        [code, description],
      );
      await queryRunner.query(
        `INSERT INTO auth.role_permissions (role, permission_id)
         SELECT r.role, p.permission_id FROM (VALUES ('admin'), ('super_admin')) AS r(role)
         CROSS JOIN auth.permissions p WHERE p.code = $1
         ON CONFLICT (role, permission_id) DO NOTHING`,
        [code],
      );
    }

    // The ONLY seeded product decision: Sprint 1 service type. No tariff,
    // SLA, notice, follow-up limit or topic/intent is invented here.
    await queryRunner.query(
      `INSERT INTO service_case.service_types (domain, key, name_fa, version, active)
       VALUES ('pharmacist_services', 'text_consultation', 'مشاوره متنی داروساز', 1, true)
       ON CONFLICT (domain, key, version) DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reversible: both schemas were created by THIS migration and contain no
    // pre-existing data. Application data must be backed up before a down.
    await queryRunner.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code IN ('service_case.catalog.manage','service_case.admin.manage','service_case.finance.manage'))`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code IN ('service_case.catalog.manage','service_case.admin.manage','service_case.finance.manage')`,
    );
    await queryRunner.query(
      `DROP SCHEMA IF EXISTS pharmacist_services CASCADE`,
    );
    await queryRunner.query(`DROP SCHEMA IF EXISTS service_case CASCADE`);
  }
}
