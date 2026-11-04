import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DR-11 / Q1+Q3 — least-privilege system contexts under RLS.
 *
 * Phase 1/2 policies accepted ANY named system context (`app.rls_service`)
 * for SELECT on every protected table. That satisfied "named, not generic"
 * but not "purpose-specific": the content-targeting context could read the
 * medication record, and the (now retired, DR-10) admin-health context could
 * read everything.
 *
 * This migration narrows every service-read policy to the contexts that have
 * a reviewed reader for that domain, and gives background measurement
 * processing its own dedicated identity:
 *
 *   - `measurement-alert` — the measurement alert worker. It may SELECT the
 *     record it was queued for (and its components). It has no write policy:
 *     threshold/alert writes go through the application services, never
 *     through this identity, and it never impersonates a patient.
 *   - medication domains — `medication-worker` (pharmacy refill centre),
 *     `support-customer` (ticket-scoped customer context), `content-targeting`
 *     (audience engine), `report-aggregation` (report readers).
 *   - symptom/activity/routine/care-task/health domains —
 *     `report-aggregation`, `content-targeting`.
 *   - chat — `support-customer` only.
 *
 * `admin-health` is removed from every policy (DR-10: admin has no ordinary
 * identifiable health-data access). An unknown or retired context name now
 * matches no policy anywhere — fail closed.
 */
const currentService = `NULLIF(current_setting('app.rls_service', true), '')`;

const inList = (names: string[]) =>
  `${currentService} IN (${names.map((n) => `'${n}'`).join(',')})`;

const MEDICATION_CONTEXTS = [
  'medication-worker',
  'support-customer',
  'content-targeting',
  'report-aggregation',
];
const DOMAIN_CONTEXTS = ['report-aggregation', 'content-targeting'];

interface ServicePolicy {
  schema: string;
  table: string;
  policy: string;
  contexts: string[];
}

const POLICIES: ServicePolicy[] = [
  {
    schema: 'medication',
    table: 'patient_medications',
    policy: 'patient_medication_service_read_v1',
    contexts: MEDICATION_CONTEXTS,
  },
  {
    schema: 'medication',
    table: 'medication_intake_logs',
    policy: 'medication_intake_logs_service_read_v1',
    contexts: MEDICATION_CONTEXTS,
  },
  {
    schema: 'medication',
    table: 'medication_adherence',
    policy: 'medication_adherence_service_read_v1',
    contexts: MEDICATION_CONTEXTS,
  },
  {
    schema: 'medication',
    table: 'medication_inventory',
    policy: 'medication_inventory_service_read_v1',
    contexts: MEDICATION_CONTEXTS,
  },
  {
    schema: 'medication',
    table: 'medication_plans',
    policy: 'medication_plans_service_read_v1',
    contexts: MEDICATION_CONTEXTS,
  },
  {
    schema: 'medication',
    table: 'medication_inventory_events',
    policy: 'medication_inventory_events_service_read_v1',
    contexts: MEDICATION_CONTEXTS,
  },
  {
    schema: 'medication',
    table: 'medication_streak',
    policy: 'medication_streak_service_read_v1',
    contexts: MEDICATION_CONTEXTS,
  },
  {
    schema: 'symptom',
    table: 'symptom_logs',
    policy: 'symptom_logs_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'symptom',
    table: 'symptom_log_items',
    policy: 'symptom_log_items_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'symptom',
    table: 'symptom_plans',
    policy: 'symptom_plans_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'symptom',
    table: 'symptom_plan_items',
    policy: 'symptom_plan_items_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'symptom',
    table: 'symptom_reminder_links',
    policy: 'symptom_reminder_links_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'activity',
    table: 'activity_logs',
    policy: 'activity_logs_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'activity',
    table: 'activity_plans',
    policy: 'activity_plans_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'activity',
    table: 'activity_daily_stats',
    policy: 'activity_daily_stats_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'activity',
    table: 'activity_reminder_links',
    policy: 'activity_reminder_links_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'activity',
    table: 'reminder_interactions',
    policy: 'reminder_interactions_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'routine',
    table: 'routines',
    policy: 'routines_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'routine',
    table: 'blocks',
    policy: 'blocks_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'routine',
    table: 'items',
    policy: 'items_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'routine',
    table: 'tasks',
    policy: 'tasks_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'public',
    table: 'care_tasks',
    policy: 'care_tasks_service_read_v1',
    contexts: DOMAIN_CONTEXTS,
  },
  {
    schema: 'communication',
    table: 'chat_conversations',
    policy: 'chat_conversations_service_read_v1',
    contexts: ['support-customer'],
  },
  {
    schema: 'communication',
    table: 'chat_messages',
    policy: 'chat_messages_service_read_v1',
    contexts: ['support-customer'],
  },
];

function recreate({ schema, table, policy, contexts }: ServicePolicy): string {
  return `DROP POLICY IF EXISTS ${policy} ON ${schema}.${table};
  CREATE POLICY ${policy} ON ${schema}.${table} FOR SELECT USING (${inList(contexts)});`;
}

export const RLS_LEAST_PRIVILEGE_SQL = `
  ${POLICIES.map(recreate).join('\n  ')}
  DROP POLICY IF EXISTS measurement_service_read_v1 ON measurement.records;
  CREATE POLICY measurement_service_read_v1 ON measurement.records FOR SELECT
    USING (${inList(['measurement-alert'])});
  DROP POLICY IF EXISTS measurement_component_service_read_v1 ON measurement.record_components;
  CREATE POLICY measurement_component_service_read_v1 ON measurement.record_components FOR SELECT
    USING (${inList(['measurement-alert'])});
`;

export const RLS_MEASUREMENT_SERVICE_POLICY_NAMES = [
  'measurement_service_read_v1',
  'measurement_component_service_read_v1',
];

export class RlsLeastPrivilegeContexts1799800000000 implements MigrationInterface {
  name = 'RlsLeastPrivilegeContexts1799800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(RLS_LEAST_PRIVILEGE_SQL);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Fail-closed rollback: remove the measurement-alert identity entirely
    // and keep the narrowed lists (never restore the any-context model).
    await queryRunner.query(`
      DROP POLICY IF EXISTS measurement_service_read_v1 ON measurement.records;
      DROP POLICY IF EXISTS measurement_component_service_read_v1 ON measurement.record_components;
    `);
  }
}
