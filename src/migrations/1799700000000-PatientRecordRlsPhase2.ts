import { MigrationInterface, QueryRunner } from 'typeorm';

import { RLS_SERVICE_CONTEXTS } from '../modules/security/services/rls-context.service';

/**
 * Row-level security, phase 2: the rest of the patient record.
 *
 * Phase 1 protected `measurement.records` / `record_components`
 * (1799400000000) and `medication.patient_medications` (1799600000000). This
 * migration extends the *same* subject model to every remaining table that
 * holds patient-scoped clinical data:
 *
 *   1. the patient themself (`user_profiles.patients.user_id` = actor, or the
 *      account that owns the row for account-scoped tables);
 *   2. a caregiver inside a LIVE `caregiver` Connection with a CURRENT
 *      `granted` consent (policy v1.1) and the domain permission present in
 *      BOTH the connection grant list and the consent snapshot;
 *   3. a named system context (`app.rls_service`, allow-listed in
 *      `RlsContextService`) — SELECT only, for the reporting/support/targeting
 *      readers that already use it. Writes always require a real actor.
 *
 * Deliberately NOT in this migration (documented, fail-closed at the app
 * layer, waiting on an external decision — see DR-13 / DR-11):
 *   - `prescription.prescriptions`: the writer is a pharmacist, and the staff
 *     write model under RLS is exactly the open DR-13 question. Inventing a
 *     pharmacist branch here would pre-empt that decision.
 *   - `progress.view_share_codes`, `progress.share_access_logs`,
 *     `progress.pdf_export_jobs`: share access is exercised anonymously by
 *     design (failed attempts are logged for abuse detection) and PDF jobs are
 *     background work; both need the DR-11 service-write model.
 *   - Reference/catalog tables (no patient subject) and content-platform
 *     tables (staff-scoped, not patient-scoped).
 *
 * `FORCE ROW LEVEL SECURITY` is applied everywhere, including the measurement
 * tables from phase 1 (which were only `ENABLE`d): the table owner must not
 * silently bypass the policies. Background/sync writers that run without an
 * actor keep failing closed (DR-11) instead of impersonating a patient.
 */
const currentActor = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
const currentService = `NULLIF(current_setting('app.rls_service', true), '')`;

const serviceCanRead = `${currentService} IN (${RLS_SERVICE_CONTEXTS.map(
  (name) => `'${name}'`,
).join(',')})`;

function caregiverCan(patientColumn: string, grants: string): string {
  return `EXISTS (
    SELECT 1 FROM public.connections connection
    JOIN user_profiles.patients patient ON patient.patient_id = connection.target_person_id
    JOIN user_profiles.caregivers caregiver ON caregiver.caregiver_id = connection.acceptor_person_id
      AND caregiver.user_id = connection.acceptor_account_id
    JOIN user_profiles.relationship_consents consent ON consent.relationship_id = connection.id
      AND consent.subject_user_id = patient.user_id
      AND consent.actor_user_id = connection.acceptor_account_id
      AND consent.status = 'granted' AND consent.policy_version = 'v1.1'
    WHERE connection.connection_type = 'caregiver'
      AND connection.requester_person_id = ${patientColumn}
      AND connection.target_person_id = ${patientColumn}
      AND connection.acceptor_account_id = ${currentActor}
      AND connection.status = 'active' AND connection.revoked_at IS NULL
      AND (connection.expires_at IS NULL OR connection.expires_at > now())
      AND EXISTS (SELECT 1 FROM unnest(string_to_array(connection.permissions, ',')) AS grant_value
        WHERE lower(trim(grant_value)) IN (${grants}))
      AND EXISTS (SELECT 1 FROM unnest(consent.permission_snapshot) AS consent_value
        WHERE lower(trim(consent_value)) IN (${grants}))
  )`;
}

function patientOwns(patientColumn: string): string {
  return `EXISTS (
    SELECT 1 FROM user_profiles.patients patient
    WHERE patient.patient_id = ${patientColumn} AND patient.user_id = ${currentActor}
  )`;
}

interface TableSpec {
  schema: string;
  table: string;
  /** Expression (in terms of the table's own columns) yielding patient_id. */
  patientColumn: string;
  /** Extra self-scope expression, e.g. account-owned rows. */
  selfExtra?: string;
  readGrants: string;
  writeGrants: string;
  /** Account-scoped tables (health bridge): only the owning account. */
  accountScoped?: boolean;
}

const MED_READ = `'view_medications','log_medications','edit_medications','manage_medication_plan','view_adherence'`;
const MED_WRITE = `'log_medications','edit_medications','manage_medication_plan'`;
const MED_PLAN_WRITE = `'edit_medications','manage_medication_plan'`;
const SYMPTOM_READ = `'view_symptoms','log_symptoms','edit_symptoms','view_mood','log_mood'`;
const SYMPTOM_WRITE = `'log_symptoms','edit_symptoms','log_mood'`;
const SYMPTOM_ITEM_READ = `'view_symptoms','log_symptoms','edit_symptoms'`;
const ACTIVITY_READ = `'view_activities','log_activities','edit_activities','manage_activity_plan'`;
const ACTIVITY_WRITE = `'log_activities','edit_activities','manage_activity_plan'`;
const ROUTINE_READ = `'view_routines','manage_routines','edit_routines'`;
const ROUTINE_WRITE = `'manage_routines','edit_routines'`;

const pmPatient = (table: string) =>
  `(SELECT pm.patient_id FROM medication.patient_medications pm WHERE pm.patient_medication_id = ${table}.patient_medication_id)`;

const TABLES: TableSpec[] = [
  {
    schema: 'medication',
    table: 'medication_intake_logs',
    patientColumn: pmPatient('medication_intake_logs'),
    readGrants: MED_READ,
    writeGrants: MED_WRITE,
  },
  {
    schema: 'medication',
    table: 'medication_adherence',
    patientColumn: pmPatient('medication_adherence'),
    readGrants: MED_READ,
    writeGrants: MED_WRITE,
  },
  {
    schema: 'medication',
    table: 'medication_inventory',
    patientColumn: pmPatient('medication_inventory'),
    readGrants: MED_READ,
    writeGrants: MED_WRITE,
  },
  {
    schema: 'medication',
    table: 'medication_plans',
    patientColumn: pmPatient('medication_plans'),
    readGrants: MED_READ,
    writeGrants: MED_PLAN_WRITE,
  },
  {
    schema: 'medication',
    table: 'medication_inventory_events',
    patientColumn: pmPatient('medication_inventory_events'),
    readGrants: MED_READ,
    writeGrants: MED_WRITE,
  },
  {
    schema: 'medication',
    table: 'medication_streak',
    patientColumn: pmPatient('medication_streak'),
    readGrants: MED_READ,
    writeGrants: MED_WRITE,
  },
  {
    schema: 'symptom',
    table: 'symptom_logs',
    patientColumn: 'symptom_logs.patient_id',
    readGrants: SYMPTOM_READ,
    writeGrants: SYMPTOM_WRITE,
  },
  {
    schema: 'symptom',
    table: 'symptom_log_items',
    patientColumn: `(SELECT sl.patient_id FROM symptom.symptom_logs sl WHERE sl.log_id = symptom_log_items.log_id)`,
    readGrants: SYMPTOM_ITEM_READ,
    writeGrants: SYMPTOM_WRITE,
  },
  {
    schema: 'symptom',
    table: 'symptom_plans',
    patientColumn: 'symptom_plans.patient_id',
    readGrants: SYMPTOM_READ,
    writeGrants: SYMPTOM_WRITE,
  },
  {
    schema: 'activity',
    table: 'activity_logs',
    patientColumn: 'activity_logs.patient_id',
    readGrants: ACTIVITY_READ,
    writeGrants: ACTIVITY_WRITE,
  },
  {
    schema: 'activity',
    table: 'activity_plans',
    patientColumn: 'activity_plans.patient_id',
    readGrants: ACTIVITY_READ,
    writeGrants: ACTIVITY_WRITE,
  },
  {
    schema: 'activity',
    table: 'activity_daily_stats',
    patientColumn: 'activity_daily_stats.patient_id',
    readGrants: ACTIVITY_READ,
    writeGrants: ACTIVITY_WRITE,
  },
  // NOTE: `owner_user_id` on routine rows is the *creator* (often the
  // caregiver), never the subject. It is deliberately not a policy subject:
  // a revoked caregiver must lose database-level access with the connection.
  {
    schema: 'routine',
    table: 'routines',
    patientColumn: 'routines.patient_id',
    readGrants: ROUTINE_READ,
    writeGrants: ROUTINE_WRITE,
  },
  {
    schema: 'routine',
    table: 'blocks',
    patientColumn: `(SELECT r.patient_id FROM routine.routines r WHERE r.id = blocks.routine_id)`,
    readGrants: ROUTINE_READ,
    writeGrants: ROUTINE_WRITE,
  },
  {
    schema: 'routine',
    table: 'items',
    patientColumn: `(SELECT r.patient_id FROM routine.blocks b JOIN routine.routines r ON r.id = b.routine_id WHERE b.id = items.block_id)`,
    readGrants: ROUTINE_READ,
    writeGrants: ROUTINE_WRITE,
  },
  {
    schema: 'routine',
    table: 'tasks',
    patientColumn: 'tasks.patient_id',
    readGrants: ROUTINE_READ,
    writeGrants: ROUTINE_WRITE,
  },
  {
    schema: 'public',
    table: 'care_tasks',
    patientColumn: 'care_tasks.patient_id',
    readGrants: `'manage_care_tasks'`,
    writeGrants: `'manage_care_tasks'`,
  },
  {
    schema: 'symptom',
    table: 'symptom_plan_items',
    patientColumn: `(SELECT sp.patient_id FROM symptom.symptom_plans sp WHERE sp.plan_id = symptom_plan_items.plan_id)`,
    readGrants: SYMPTOM_READ,
    writeGrants: SYMPTOM_WRITE,
  },
  {
    schema: 'symptom',
    table: 'symptom_reminder_links',
    patientColumn: `(SELECT sp.patient_id FROM symptom.symptom_plans sp WHERE sp.plan_id = symptom_reminder_links.plan_id)`,
    readGrants: SYMPTOM_READ,
    writeGrants: SYMPTOM_WRITE,
  },
  {
    schema: 'activity',
    table: 'activity_reminder_links',
    patientColumn: `(SELECT ap.patient_id FROM activity.activity_plans ap WHERE ap.id = activity_reminder_links.activity_plan_id)`,
    readGrants: ACTIVITY_READ,
    writeGrants: ACTIVITY_WRITE,
  },
  {
    schema: 'activity',
    table: 'reminder_interactions',
    patientColumn: 'reminder_interactions.patient_id',
    readGrants: ACTIVITY_READ,
    writeGrants: ACTIVITY_WRITE,
  },
  {
    schema: 'health',
    table: 'health_observations',
    patientColumn: 'health_observations.user_id',
    readGrants: '',
    writeGrants: '',
    accountScoped: true,
  },
  {
    schema: 'health',
    table: 'health_connectors',
    patientColumn: 'health_connectors.user_id',
    readGrants: '',
    writeGrants: '',
    accountScoped: true,
  },
];

function tableSql(spec: TableSpec): string {
  const qualified = `${spec.schema}.${spec.table}`;
  const prefix = spec.table;
  const self = spec.accountScoped
    ? `${spec.patientColumn} = ${currentActor}`
    : `(${patientOwns(spec.patientColumn)}${spec.selfExtra ? ` OR ${spec.selfExtra}` : ''})`;
  const lines = [
    `ALTER TABLE ${qualified} ENABLE ROW LEVEL SECURITY;`,
    `ALTER TABLE ${qualified} FORCE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS ${prefix}_patient_all_v1 ON ${qualified};`,
    `DROP POLICY IF EXISTS ${prefix}_caregiver_read_v1 ON ${qualified};`,
    `DROP POLICY IF EXISTS ${prefix}_caregiver_write_v1 ON ${qualified};`,
    `DROP POLICY IF EXISTS ${prefix}_service_read_v1 ON ${qualified};`,
    `CREATE POLICY ${prefix}_patient_all_v1 ON ${qualified} FOR ALL USING (${self}) WITH CHECK (${self});`,
  ];
  if (!spec.accountScoped) {
    lines.push(
      `CREATE POLICY ${prefix}_caregiver_read_v1 ON ${qualified} FOR SELECT USING (${caregiverCan(spec.patientColumn, spec.readGrants)});`,
      `CREATE POLICY ${prefix}_caregiver_write_v1 ON ${qualified} FOR ALL USING (${caregiverCan(spec.patientColumn, spec.writeGrants)}) WITH CHECK (${caregiverCan(spec.patientColumn, spec.writeGrants)});`,
      `CREATE POLICY ${prefix}_service_read_v1 ON ${qualified} FOR SELECT USING (${serviceCanRead});`,
    );
  }
  return lines.join('\n  ');
}

const participant = (conversationColumn: string) =>
  `EXISTS (SELECT 1 FROM communication.conversation_participants p WHERE p.conversation_id = ${conversationColumn} AND p.user_id = ${currentActor})`;

const CHAT_SQL = `
  ALTER TABLE communication.chat_conversations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE communication.chat_conversations FORCE ROW LEVEL SECURITY;
  ALTER TABLE communication.conversation_participants ENABLE ROW LEVEL SECURITY;
  ALTER TABLE communication.conversation_participants FORCE ROW LEVEL SECURITY;
  ALTER TABLE communication.chat_messages ENABLE ROW LEVEL SECURITY;
  ALTER TABLE communication.chat_messages FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chat_conversations_participant_v1 ON communication.chat_conversations;
  DROP POLICY IF EXISTS chat_conversations_open_v1 ON communication.chat_conversations;
  DROP POLICY IF EXISTS chat_conversations_service_read_v1 ON communication.chat_conversations;
  DROP POLICY IF EXISTS conversation_participants_member_v1 ON communication.conversation_participants;
  DROP POLICY IF EXISTS conversation_participants_join_v1 ON communication.conversation_participants;
  DROP POLICY IF EXISTS chat_messages_participant_read_v1 ON communication.chat_messages;
  DROP POLICY IF EXISTS chat_messages_participant_write_v1 ON communication.chat_messages;
  DROP POLICY IF EXISTS chat_messages_service_read_v1 ON communication.chat_messages;
  CREATE POLICY chat_conversations_participant_v1 ON communication.chat_conversations FOR SELECT
    USING (${participant('chat_conversations.conversation_id')});
  CREATE POLICY chat_conversations_open_v1 ON communication.chat_conversations FOR INSERT
    WITH CHECK (opened_by = ${currentActor});
  CREATE POLICY chat_conversations_service_read_v1 ON communication.chat_conversations FOR SELECT
    USING (${serviceCanRead});
  -- A participant row is visible to its own user only. (Referencing
  -- conversation_participants from its own policy would recurse infinitely;
  -- the EXISTS checks in the conversation/message policies evaluate this
  -- policy with user_id = actor, which is exactly the membership test.)
  CREATE POLICY conversation_participants_member_v1 ON communication.conversation_participants FOR SELECT
    USING (user_id = ${currentActor});
  CREATE POLICY conversation_participants_join_v1 ON communication.conversation_participants FOR INSERT
    WITH CHECK (user_id = ${currentActor} OR EXISTS (
      SELECT 1 FROM communication.chat_conversations c
      WHERE c.conversation_id = conversation_participants.conversation_id AND c.opened_by = ${currentActor}));
  CREATE POLICY chat_messages_participant_read_v1 ON communication.chat_messages FOR SELECT
    USING (${participant('chat_messages.conversation_id')});
  CREATE POLICY chat_messages_participant_write_v1 ON communication.chat_messages FOR INSERT
    WITH CHECK (sender_id = ${currentActor} AND ${participant('chat_messages.conversation_id')});
  CREATE POLICY chat_messages_service_read_v1 ON communication.chat_messages FOR SELECT
    USING (${serviceCanRead});
`;

const CARE_TASK_ASSIGNEE_SQL = `
  DROP POLICY IF EXISTS care_tasks_assignee_v1 ON public.care_tasks;
  CREATE POLICY care_tasks_assignee_v1 ON public.care_tasks FOR SELECT
    USING (assigned_to_user_id = ${currentActor});
  DROP POLICY IF EXISTS care_tasks_assignee_update_v1 ON public.care_tasks;
  CREATE POLICY care_tasks_assignee_update_v1 ON public.care_tasks FOR UPDATE
    USING (assigned_to_user_id = ${currentActor})
    WITH CHECK (assigned_to_user_id = ${currentActor});
`;

/** Shared with the startup verifier; SQL is fixed for this revision. */
export const PATIENT_RECORD_RLS_PHASE2_SQL = `
  ALTER TABLE measurement.records FORCE ROW LEVEL SECURITY;
  ALTER TABLE measurement.record_components FORCE ROW LEVEL SECURITY;
  ${TABLES.map(tableSql).join('\n  ')}
  ${CARE_TASK_ASSIGNEE_SQL}
  ${CHAT_SQL}
`;

export const PATIENT_RECORD_PHASE2_TABLES = TABLES.map(
  (spec) => `${spec.schema}.${spec.table}`,
);

const ACCOUNT_SCOPED = new Set(['health_observations', 'health_connectors']);

/** Every policy name this migration installs — the startup verifier's list. */
export const PATIENT_RECORD_PHASE2_POLICY_NAMES: string[] = [
  ...TABLES.flatMap((spec) =>
    ACCOUNT_SCOPED.has(spec.table)
      ? [`${spec.table}_patient_all_v1`]
      : [
          `${spec.table}_patient_all_v1`,
          `${spec.table}_caregiver_read_v1`,
          `${spec.table}_caregiver_write_v1`,
          `${spec.table}_service_read_v1`,
        ],
  ),
  'care_tasks_assignee_v1',
  'care_tasks_assignee_update_v1',
  'chat_conversations_participant_v1',
  'chat_conversations_open_v1',
  'chat_conversations_service_read_v1',
  'conversation_participants_member_v1',
  'conversation_participants_join_v1',
  'chat_messages_participant_read_v1',
  'chat_messages_participant_write_v1',
  'chat_messages_service_read_v1',
];

export class PatientRecordRlsPhase21799700000000 implements MigrationInterface {
  name = 'PatientRecordRlsPhase21799700000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(PATIENT_RECORD_RLS_PHASE2_SQL);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Fail-closed rollback: remove the phase-2 caregiver/service grants and
    // keep row security enabled with the self/participant policies only.
    // Never restore an unfiltered state.
    const drops = TABLES.flatMap((spec) => {
      const qualified = `${spec.schema}.${spec.table}`;
      return [
        `DROP POLICY IF EXISTS ${spec.table}_caregiver_read_v1 ON ${qualified};`,
        `DROP POLICY IF EXISTS ${spec.table}_caregiver_write_v1 ON ${qualified};`,
        `DROP POLICY IF EXISTS ${spec.table}_service_read_v1 ON ${qualified};`,
      ];
    });
    await queryRunner.query(`
      ${drops.join('\n      ')}
      DROP POLICY IF EXISTS chat_messages_service_read_v1 ON communication.chat_messages;
      DROP POLICY IF EXISTS chat_conversations_service_read_v1 ON communication.chat_conversations;
      DROP POLICY IF EXISTS care_tasks_assignee_v1 ON public.care_tasks;
      DROP POLICY IF EXISTS care_tasks_assignee_update_v1 ON public.care_tasks;
    `);
  }
}
