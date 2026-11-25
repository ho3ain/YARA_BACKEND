/**
 * TypeORM DataSource for CLI operations (Phase 2 / DBMIG-002).
 *
 * This file is the single source of truth for TypeORM CLI commands:
 *   - `npm run migration:generate`
 *   - `npm run migration:run`
 *   - `npm run migration:revert`
 *   - `npm run migration:show`
 *
 * The runtime app uses the async `TypeOrmModule.forRootAsync` in
 * `app.module.ts`; this DataSource exists ONLY so the TypeORM CLI
 * can discover entities and migrations from a single, stable entry
 * point.
 *
 * Phase 2 contract (DBCFG-001, DBMIG-001..002):
 *   - synchronize: ALWAYS false at the DataSource level. Migration
 *     is the only path for non-Development schema changes.
 *   - entities: explicit list (not autoLoadEntities) so the CLI can
 *     discover them without booting the NestJS app.
 *   - migrations: `src/migrations/*.ts` (dev via ts-node) and
 *     `dist/migrations/*.js` (production).
 *
 * Environment contract:
 *   - DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD, DB_NAME: required.
 *   - DB_SYNCHRONIZE: ignored here (always false at DataSource level).
 *
 * For Development, the application can still use
 * `synchronize: true` via `app.module.ts` so the inner loop remains
 * fast; the DataSource stays `synchronize: false` to enforce the
 * "migrations are the only path" rule for CLI operations.
 *
 * IMPORTANT — entity selection rationale:
 *   - Canonical entities are imported from their canonical location
 *     (e.g. `entities/notification/notification-preferences.entity`).
 *   - Legacy duplicates that were deprecated in earlier Epics
 *     (e.g. `entities/user-profiles/notification-preferences.entity`)
 *     are NOT imported here. This matches the canonical model
 *     registered in `app.module.ts` and prevents accidental
 *     schema re-introduction of legacy tables.
 */
import 'reflect-metadata';
import { PROVIDER_ENTITIES } from './modules/provider-foundation/provider.entities';
import { INTAKE_ENTITIES } from './modules/intake/entities/intake.entities';
import { DATA_SHARING_ENTITIES } from './modules/data-sharing/entities/data-sharing.entities';
import { SAFETY_ENTITIES } from './modules/safety/entities/safety.entities';
import { CARE_MATCHING_ENTITIES } from './modules/care-matching/entities/matching.entities';
import { BOOKING_ENTITIES } from './modules/booking/entities/booking.entities';
import { COMMUNITY_FEED_ENTITIES } from './modules/community/entities/feed-entities';
import { CareHandover } from './modules/care-handover/entities/care-handover.entity';
import * as dotenv from 'dotenv';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, DataSourceOptions } from 'typeorm';

import { ProgressPdfExportJob } from './modules/progress/entities/progress-pdf-export-job.entity';
import { ProgressShareAccessLog } from './modules/progress/entities/progress-share-access-log.entity';
import { ProgressViewConfig } from './modules/progress/entities/progress-view-config.entity';
import { ProgressViewShareCode } from './modules/progress/entities/progress-share-code.entity';
import { ActivityDailyStats } from './entities/activity/activity-daily-stats.entity';
import { ActivityLog } from './entities/activity/activity-log.entity';
import { ActivityPlan } from './entities/activity/activity-plan.entity';
import { ActivityReminderLink } from './entities/activity/activity-reminder-link.entity';
import { ActivityTemplate } from './entities/activity/activity-template.entity';
import { ReminderInteraction } from './entities/activity/reminder-interaction.entity';
import { MedicalAuditLog } from './entities/audit/medical-audit-log.entity';
import { UserSecuritySettings } from './entities/auth/user-security-settings.entity';
import { ConsentGrant } from './modules/consents/entities/consent-grant.entity';
import { RelationshipConsent } from './modules/consents/entities/relationship-consent.entity';
import { DevicePrincipal } from './modules/account-data/entities/device-principal.entity';
import { DataExportJob } from './modules/account-data/entities/data-export-job.entity';
import { HealthConnector } from './modules/health-connection/entities/health-connector.entity';
import { HealthObservation } from './modules/health-connection/entities/health-observation.entity';
import { UserSession } from './entities/auth/user-session.entity';
import { UserVerificationToken } from './entities/auth/user-verification-token.entity';
import { User } from './entities/auth/user.entity';
import { ChatConversation } from './entities/communication/chat-conversation.entity';
import { ChatMessage } from './entities/communication/chat-message.entity';
import { ConversationParticipant } from './entities/communication/conversation-participant.entity';
import { SupportCategory } from './entities/communication/support-taxonomy.entity';
import { SupportTicketEvent } from './entities/communication/support-taxonomy.entity';
import { Connection } from './modules/connection/entities/connection.entity';
import { CareTask } from './modules/care-task/entities/care-task.entity';
import { ConnectionAudit } from './modules/connection/entities/connectionAudit.entity';
import { ConnectionRequest } from './modules/connection/entities/connectionRequest.entity';
import { MeasurementDefinition } from './entities/measurement/measurement-definition.entity';
import { MeasurementPlan } from './entities/measurement/measurement-plan.entity';
import { MeasurementRecipient } from './entities/measurement/measurement-recipient.entity';
import { MeasurementRecordComponent } from './entities/measurement/measurement-record-component.entity';
import { MeasurementRecord } from './entities/measurement/measurement-record.entity';
import { MeasurementUnit } from './entities/measurement/measurement-unit.entity';
import { DrugInteraction } from './entities/medication/drug-interaction.entity';
import { MedicationAdherence } from './entities/medication/medication-adherence.entity';
import { MedicationCatalog } from './entities/medication/medication-catalog.entity';
import { MedicationCategory } from './entities/medication/medication-category.entity';
import { MedicationIntakeLog } from './entities/medication/medication-intake-log.entity';
import { MedicationInventory } from './entities/medication/medication-inventory.entity';
import { MedicationPlan } from './entities/medication/medication-plan.entity';
import { MedicationStreak } from './entities/medication/medication-streak.entity';
import { Medication } from './entities/medication/medication.entity';
import { PatientMedication } from './entities/medication/patient-medication.entity';
import { PatientInjectionLog } from './entities/medication/patient-injection-log.entity';
import { RefillRequest } from './entities/medication/refill-request.entity';
import { NotificationAttempt } from './entities/notification/notification-attempt.entity';
// Canonical (Epic 9 / STAB-11). Legacy `user-profiles/notification-preferences`
// is intentionally NOT imported.
import { NotificationPreferences } from './entities/notification/notification-preferences.entity';
import { NotificationTemplate } from './entities/notification/notification-template.entity';
import { Notification } from './entities/notification/notification.entity';
import { PharmacyBranch } from './entities/pharmacy/pharmacy-branch.entity';
import { PharmacyInventory } from './entities/pharmacy/pharmacy-inventory.entity';
import { Pharmacy } from './entities/pharmacy/pharmacy.entity';
import { PharmacistFavoriteMedication } from './entities/prescription/pharmacist-favorite-medication.entity';
import { PrescriptionItem } from './entities/prescription/prescription-item.entity';
import { Prescription } from './entities/prescription/prescription.entity';
import { PrescriptionTemplate } from './entities/prescription/prescription-template.entity';
import { ApiIdempotencyKey } from './entities/public/idempotency-key.entity';
import { ReminderExecution } from './entities/reminder/reminder-execution.entity';
import { ReminderOccurrence } from './entities/reminder/reminder-occurrence.entity';
import { Reminder } from './entities/reminder/reminder.entity';
import { RoutineBlock } from './entities/routine/routine-block.entity';
import { RoutineItem } from './entities/routine/routine-item.entity';
import { RoutineTask } from './entities/routine/routine-tasks.entity';
import { Routine } from './entities/routine/routine.entity';
import { SymptomReminderLink } from './entities/symptom/symptom-reminder-link.entity';
import { Symptom } from './entities/symptom/symptom.entity';
import { SymptomAlias } from './entities/symptom/symptomAlias.entity';
import { SymptomCategory } from './entities/symptom/symptomCategory.entity';
import { SymptomLog } from './entities/symptom/symptomLog.entity';
import { SymptomLogItem } from './entities/symptom/symptomLogItem.entity';
import { SymptomPlan } from './entities/symptom/symptomPlan.entity';
import { SymptomPlanItem } from './entities/symptom/symptomPlanItem.entity';
import { PatientHealthLog } from './entities/tracking/patient-health-log.entity';
import { PatientSymptom } from './entities/tracking/patient-symptom.entity';
import { PatientVital } from './entities/tracking/patient-vital.entity';
import { CaregiverInvite } from './entities/user-profiles/caregiver-invite.entity';
import { Caregiver } from './entities/user-profiles/caregiver.entity';
import { PatientCaregiverAuditLog } from './entities/user-profiles/patient-caregiver-audit-logs.entity';
import { PatientCaregiver } from './entities/user-profiles/patient-caregiver.entity';
import {
  ContentArticle,
  ContentArticleSource,
} from './modules/content/entities/content-article.entity';
import {
  ContentArticleCondition,
  ContentArticleHealthGoal,
  ContentArticleMedication,
  ContentArticleSymptom,
  ContentArticleTag,
  ContentArticleTopic,
  ContentArticleTreatmentStage,
} from './modules/content/entities/content-article-link.entity';
import {
  ContentAction,
  ContentActionSlot,
} from './modules/content/entities/content-action.entity';
import { ContentAudienceRule } from './modules/content/entities/content-audience-rule.entity';
import { ContentCampaign } from './modules/content/entities/content-campaign.entity';
import { ContentSegment } from './modules/content/entities/content-segment.entity';
import {
  ContentArticleJourney,
  ContentJourney,
  ContentJourneyEnrollment,
  ContentJourneyProgress,
  ContentJourneyStep,
} from './modules/content/entities/content-journey.entity';
import { ContentProduct } from './modules/content/entities/content-product.entity';
import { ContentInteraction } from './modules/content/entities/content-interaction.entity';
import {
  ContentUserPreference,
  ContentUserSettings,
} from './modules/content/entities/content-preference.entity';
import { ContentRankingConfig } from './modules/content/entities/content-ranking-config.entity';
import {
  ContentHealthGoal,
  ContentTag,
  ContentTopic,
  ContentTreatmentStage,
} from './modules/content/entities/content-taxonomy.entity';

import { Patient } from './entities/user-profiles/patient.entity';
import { Pharmacist } from './entities/user-profiles/pharmacist.entity';

// RELEASE-VERIFICATION DB-01.
//
// The Operations Platform domains were missing from this registry. Because the
// CLI DataSource builds its entity model from the explicit ENTITIES list (it
// cannot use autoLoadEntities without booting Nest), `npm run migration:generate`
// diffed an INCOMPLETE model against the real schema and emitted a 602-line
// migration that DROPPED 32 constraints and 22 indexes which application code
// actively depends on — among them:
//
//   UQ_support_one_open_case          (support: one open ticket per customer)
//   UQ_support_message_dedupe         (support: OPS-047 message idempotency)
//   UQ_support_message_seq            (support: per-ticket message ordering)
//   UQ_notification_idempotency_key   (notification: delivery idempotency)
//   uq_reminder_active_entity         (reminder: no duplicate active reminders)
//   uq_reminder_occurrence_due        (reminder: no duplicate occurrences)
//   uq_pharmacies_organization        (pharmacy: one pharmacy per organisation)
//   CHK_users_role_allowed            (auth: role vocabulary)
//   ck_refill_requests_status         (pharmacy: refill state machine)
//
// Applying that generated file would have silently destroyed idempotency,
// cross-organisation uniqueness and the refill state machine, while the
// services kept catching those unique-violation codes — i.e. the damage would
// present as quietly degraded behaviour, not as an error.
//
// Registering the owning entities removes the false diff.
import { Permission } from './entities/auth/permission.entity';
import { RolePermission } from './entities/auth/role-permission.entity';
import { UserDevice } from './entities/auth/user-device.entity';
import { Organization } from './entities/organization/organization.entity';
import { OrganizationMember } from './entities/organization/organization-member.entity';
import { OrganizationStaffInvite } from './entities/organization/organization-staff-invite.entity';
import { OrganizationUnit } from './entities/organization/organization-unit.entity';
import {
  ServiceTypeConfig,
  ServiceTopic,
  ServiceIntent,
  CaseFormSchema,
  PricingConfig,
  SlaPolicy,
  ServicePolicy,
} from './modules/service-case/entities/service-catalog.entity';
import {
  ServiceCase,
  CaseAnswer,
  WorkflowTransition,
  CaseTimelineEntry,
  CaseAttachment,
  CaseConsent,
  CaseReferral,
  CaseFeedback,
} from './modules/service-case/entities/service-case.entity';
import {
  CaseConversation,
  CaseMessage,
} from './modules/service-case/entities/conversation.entity';
import {
  CasePayment,
  CaseRefund,
  CaseOutboxEvent,
} from './modules/service-case/entities/financial.entity';
import {
  CommercePolicy,
  CommercePolicyChange,
  UserWallet,
  WalletLedgerEntry,
  FreeTrialQuota,
  TrialConsumption,
  TrialAllocation,
  ProPlan,
  UserSubscription,
  QuotaConsumption,
  ConsultationOrder,
  ProviderWallet,
  ProviderEarning,
  SettlementRun,
  ConsultationRefund,
  MedicalFileGrant,
  OperationsIncident,
  IncidentAction,
  AdminActionLog,
} from './modules/consultation-commerce/entities/commerce.entity';
import {
  CapabilityDenial,
  AttachmentScanEvent,
  AttachmentScanJob,
  CaseConsentEvent,
  FinancialEvent,
  FinancialReconciliationRun,
  GatewayCallback,
  OperationalMetricCounter,
  OutboxDeliveryAttempt,
} from './modules/service-case/entities/hardening.entity';
import {
  PharmacistServiceProfile,
  PharmacistCredential,
  PharmacistCapability,
  PharmacistAvailability,
  AssignmentOffer,
  AssignmentAttempt,
} from './modules/pharmacist-services/entities/pharmacist.entity';

import { Doctor } from './entities/user-profiles/doctor.entity';

dotenv.config();

/**
 * Centralised entity list. Keeping this list explicit (rather than
 * `autoLoadEntities: true`) lets the TypeORM CLI discover all
 * entities without booting the NestJS app, which is essential for
 * `migration:generate` and `migration:run` in CI.
 */
import { MedicalCondition } from './entities/medication/medical-condition.entity';
import { MedicationIndication } from './entities/medication/medication-indication.entity';

import {
  PublicProfessional,
  ProfessionalMedia,
} from './modules/public-professionals/professional.entity';

import { DirectoryOption } from './modules/public-professionals/directory-option.entity';

export const ENTITIES = [
  ...PROVIDER_ENTITIES,
  CareHandover,
  DirectoryOption,
  PublicProfessional,
  ProfessionalMedia,
  // Personalised content platform (schema `content`): editorial surface, audience
  // rules, segments, campaigns, slots, products, journeys and reader signals.
  // Listed explicitly so `migration:generate` produces the content schema for
  // production — the app boots with autoLoadEntities and synchronize in
  // Development, but a reviewed migration is the only supported path elsewhere.
  ContentTopic,
  ContentTag,
  ContentHealthGoal,
  ContentTreatmentStage,
  ContentArticle,
  ContentArticleSource,
  ContentArticleTopic,
  ContentArticleTag,
  ContentArticleCondition,
  ContentArticleMedication,
  ContentArticleSymptom,
  ContentArticleHealthGoal,
  ContentArticleTreatmentStage,
  ContentAudienceRule,
  ContentSegment,
  ContentCampaign,
  ContentAction,
  ContentActionSlot,
  ContentProduct,
  ContentJourney,
  ContentJourneyStep,
  ContentArticleJourney,
  ContentJourneyEnrollment,
  ContentJourneyProgress,
  ContentInteraction,
  ContentUserPreference,
  ContentUserSettings,
  ContentRankingConfig,

  // Progress dashboard (schema `progress`): view layout, PDF export jobs and
  // share codes. Registered here too so `migration:generate` can see them —
  // the app itself uses autoLoadEntities, the CLI does not.
  ProgressPdfExportJob,
  ProgressShareAccessLog,
  ProgressViewConfig,
  ProgressViewShareCode,
  ActivityDailyStats,
  ActivityLog,
  ActivityPlan,
  ActivityReminderLink,
  ActivityTemplate,
  ReminderInteraction,
  MedicalAuditLog,
  UserSession,
  UserVerificationToken,
  User,
  ChatConversation,
  ChatMessage,
  ConversationParticipant,
  SupportCategory,
  SupportTicketEvent,
  Connection,
  CareTask,
  ConnectionAudit,
  ConnectionRequest,
  MeasurementDefinition,
  MeasurementPlan,
  MeasurementRecipient,
  MeasurementRecordComponent,
  MeasurementRecord,
  MeasurementUnit,
  DrugInteraction,
  MedicationAdherence,
  MedicationCatalog,
  MedicationCategory,
  MedicationIntakeLog,
  MedicationInventory,
  MedicationPlan,
  MedicationStreak,
  Medication,
  PatientMedication,
  PatientInjectionLog,
  RefillRequest,
  NotificationAttempt,
  NotificationPreferences,
  NotificationTemplate,
  Notification,
  PharmacyBranch,
  PharmacyInventory,
  Pharmacy,
  PharmacistFavoriteMedication,
  PrescriptionItem,
  Prescription,
  PrescriptionTemplate,
  ApiIdempotencyKey,
  ReminderExecution,
  ReminderOccurrence,
  Reminder,
  RoutineBlock,
  RoutineItem,
  RoutineTask,
  Routine,
  SymptomReminderLink,
  Symptom,
  SymptomAlias,
  SymptomCategory,
  SymptomLog,
  SymptomLogItem,
  SymptomPlan,
  SymptomPlanItem,
  PatientHealthLog,
  PatientSymptom,
  PatientVital,
  CaregiverInvite,
  Caregiver,
  ConsentGrant,
  RelationshipConsent,
  DevicePrincipal,
  DataExportJob,
  UserSecuritySettings,
  HealthConnector,
  HealthObservation,
  PatientCaregiverAuditLog,
  PatientCaregiver,
  Patient,
  Pharmacist,
  MedicalCondition,
  MedicationIndication,

  // RELEASE-VERIFICATION DB-01 — Operations Platform domains. Registered so
  // the CLI entity model matches the schema the migrations actually build,
  // which is what stops `migration:generate` from proposing to drop the
  // operations/support/reminder/pharmacy integrity constraints listed above.
  Organization,
  OrganizationUnit,
  OrganizationMember,
  OrganizationStaffInvite,
  Permission,
  RolePermission,
  UserDevice,
  Doctor,

  // Sprint 1 — Pharmacist Services / Shared Case Core (migration
  // 1799900002000). Explicit registration keeps the CLI entity model in
  // lockstep with the schema built by the migration.
  ServiceTypeConfig,
  ServiceTopic,
  ServiceIntent,
  CaseFormSchema,
  PricingConfig,
  SlaPolicy,
  ServicePolicy,
  ServiceCase,
  CaseAnswer,
  WorkflowTransition,
  CaseTimelineEntry,
  CaseAttachment,
  CaseConsent,
  CaseReferral,
  CaseFeedback,
  CaseConversation,
  CaseMessage,
  CasePayment,
  CaseRefund,
  CaseOutboxEvent,
  FinancialEvent,
  GatewayCallback,
  FinancialReconciliationRun,
  AttachmentScanEvent,
  AttachmentScanJob,
  CapabilityDenial,
  CaseConsentEvent,
  OutboxDeliveryAttempt,
  OperationalMetricCounter,
  PharmacistServiceProfile,
  PharmacistCredential,
  PharmacistCapability,
  PharmacistAvailability,
  AssignmentOffer,
  AssignmentAttempt,

  // Consultation commerce — owner-frozen business model (migration
  // 1799900002003). Additive schema, FORCE RLS on every table.
  CommercePolicy,
  CommercePolicyChange,
  UserWallet,
  WalletLedgerEntry,
  FreeTrialQuota,
  TrialConsumption,
  TrialAllocation,
  ProPlan,
  UserSubscription,
  QuotaConsumption,
  ConsultationOrder,
  ProviderWallet,
  ProviderEarning,
  SettlementRun,
  ConsultationRefund,
  MedicalFileGrant,
  OperationsIncident,
  IncidentAction,
  AdminActionLog,
  ...INTAKE_ENTITIES,
  ...DATA_SHARING_ENTITIES,
  ...SAFETY_ENTITIES,
  ...CARE_MATCHING_ENTITIES,
  ...BOOKING_ENTITIES,
  ...COMMUNITY_FEED_ENTITIES,
];

/**
 * MIGCFG-001 (RV-B020, P1) — the migration list must contain MIGRATIONS.
 *
 * THE BUG
 * -------
 * This file used to declare:
 *
 *     migrations: [__dirname + '/migrations/*.{ts,js}']
 *
 * `src/migrations/` also contains `support-role-permissions.db.spec.ts` — a
 * Jest spec that legitimately lives next to the migration it verifies. The glob
 * matched it, so the TypeORM CLI `require`d it while discovering migrations and
 * the top-level `describe(...)` call executed outside a Jest runtime:
 *
 *     Error during migration run:
 *     ReferenceError: describe is not defined
 *         at Object.<anonymous> (src/migrations/support-role-permissions.db.spec.ts:52:41)
 *         at tryToRequire (node_modules/src/util/ImportUtils.ts:22:17)
 *
 * Result: `npm run migration:run` aborted BEFORE applying anything, on every
 * checkout. A fresh deployment could not be initialised at all — 39 real
 * migrations, 0 applied, 0 tables created — and `migration:revert` /
 * `migration:show` / `migration:generate` shared the same failure.
 *
 * THE FIX
 * -------
 * Enumerate the directory and exclude Jest test files, keeping the spec where
 * it belongs (next to its migration) and keeping every real migration in the
 * list. Sorted so discovery order is deterministic regardless of the
 * filesystem's readdir order.
 */
const MIGRATIONS_DIR = join(__dirname, 'migrations');
const TEST_FILE_PATTERN = /\.(spec|test)\.(ts|js)$/;

export const MIGRATION_FILES = readdirSync(MIGRATIONS_DIR)
  .filter((file) => /\.(ts|js)$/.test(file) && !TEST_FILE_PATTERN.test(file))
  .sort()
  .map((file) => join(MIGRATIONS_DIR, file));

export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  username: process.env.DB_USERNAME ?? 'postgres',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'salamat_application',

  // Phase 2 / DBCFG-001: synchronize is FORCED to false at the
  // DataSource level so that no CLI command can ever bypass
  // migrations. The runtime app keeps `synchronize: true` for
  // Development only; this is enforced in `app.module.ts`.
  synchronize: false,

  entities: ENTITIES,

  // Migrations are stored in `src/migrations/` (development) or
  // `dist/migrations/` (production). MIGCFG-001 (RV-B020, P1): the list is
  // resolved explicitly instead of with a `*.{ts,js}` glob — see
  // MIGRATION_FILES below for why.
  migrations: MIGRATION_FILES,

  // Migrations table name (canonical, predictable).
  migrationsTableName: 'typeorm_migrations',

  // Logging: keep CLI output readable. Use 'error' for prod,
  // override via env if needed.
  logging:
    process.env.DB_LOGGING === 'true'
      ? 'all'
      : ['error', 'migration', 'schema'],

  // Connection pool defaults. Phase 2 / DBCONN-01 / BOOT-SCHED-001.
  // Must stay in sync with TypeOrmModule.forRootAsync in app.module.ts.
  extra: {
    max: Number(process.env.DB_POOL_MAX) || 10,
    idleTimeoutMillis: Number(process.env.DB_POOL_IDLE_MS) || 30000,
    connectionTimeoutMillis: Number(process.env.DB_POOL_ACQUIRE_MS) || 15000,
    keepAlive: (process.env.DB_POOL_KEEPALIVE ?? 'true') !== 'false',
    keepAliveInitialDelayMillis:
      Number(process.env.DB_POOL_KEEPALIVE_IDLE_MS) || 10000,
    // Statement timeout (ms) — prevents runaway queries.
    statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS) || 30000,
  },
};

const dataSource = new DataSource(dataSourceOptions);
export default dataSource;
