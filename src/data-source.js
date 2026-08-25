"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.dataSourceOptions = exports.ENTITIES = void 0;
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
require("reflect-metadata");
const dotenv = __importStar(require("dotenv"));
const typeorm_1 = require("typeorm");
const activity_daily_stats_entity_1 = require("./entities/activity/activity-daily-stats.entity");
const activity_log_entity_1 = require("./entities/activity/activity-log.entity");
const activity_plan_entity_1 = require("./entities/activity/activity-plan.entity");
const activity_reminder_link_entity_1 = require("./entities/activity/activity-reminder-link.entity");
const activity_template_entity_1 = require("./entities/activity/activity-template.entity");
const reminder_interaction_entity_1 = require("./entities/activity/reminder-interaction.entity");
const medical_audit_log_entity_1 = require("./entities/audit/medical-audit-log.entity");
const user_session_entity_1 = require("./entities/auth/user-session.entity");
const user_verification_token_entity_1 = require("./entities/auth/user-verification-token.entity");
const user_entity_1 = require("./entities/auth/user.entity");
const chat_conversation_entity_1 = require("./entities/communication/chat-conversation.entity");
const chat_message_entity_1 = require("./entities/communication/chat-message.entity");
const conversation_participant_entity_1 = require("./entities/communication/conversation-participant.entity");
const connection_entity_1 = require("./entities/connection/connection.entity");
const connectionAudit_entity_1 = require("./entities/connection/connectionAudit.entity");
const connectionRequest_entity_1 = require("./entities/connection/connectionRequest.entity");
const measurement_definition_entity_1 = require("./entities/measurement/measurement-definition.entity");
const measurement_plan_entity_1 = require("./entities/measurement/measurement-plan.entity");
const measurement_recipient_entity_1 = require("./entities/measurement/measurement-recipient.entity");
const measurement_record_component_entity_1 = require("./entities/measurement/measurement-record-component.entity");
const measurement_record_entity_1 = require("./entities/measurement/measurement-record.entity");
const measurement_unit_entity_1 = require("./entities/measurement/measurement-unit.entity");
const drug_interaction_entity_1 = require("./entities/medication/drug-interaction.entity");
const medication_adherence_entity_1 = require("./entities/medication/medication-adherence.entity");
const medication_catalog_entity_1 = require("./entities/medication/medication-catalog.entity");
const medication_category_entity_1 = require("./entities/medication/medication-category.entity");
const medication_intake_log_entity_1 = require("./entities/medication/medication-intake-log.entity");
const medication_inventory_entity_1 = require("./entities/medication/medication-inventory.entity");
const medication_plan_entity_1 = require("./entities/medication/medication-plan.entity");
const medication_streak_entity_1 = require("./entities/medication/medication-streak.entity");
const medication_entity_1 = require("./entities/medication/medication.entity");
const patient_medication_entity_1 = require("./entities/medication/patient-medication.entity");
const refill_request_entity_1 = require("./entities/medication/refill-request.entity");
const notification_attempt_entity_1 = require("./entities/notification/notification-attempt.entity");
// Canonical (Epic 9 / STAB-11). Legacy `user-profiles/notification-preferences`
// is intentionally NOT imported.
const notification_preferences_entity_1 = require("./entities/notification/notification-preferences.entity");
const notification_template_entity_1 = require("./entities/notification/notification-template.entity");
const notification_entity_1 = require("./entities/notification/notification.entity");
const pharmacy_branch_entity_1 = require("./entities/pharmacy/pharmacy-branch.entity");
const pharmacy_inventory_entity_1 = require("./entities/pharmacy/pharmacy-inventory.entity");
const pharmacy_entity_1 = require("./entities/pharmacy/pharmacy.entity");
const prescription_item_entity_1 = require("./entities/prescription/prescription-item.entity");
const prescription_entity_1 = require("./entities/prescription/prescription.entity");
const idempotency_key_entity_1 = require("./entities/public/idempotency-key.entity");
const reminder_execution_entity_1 = require("./entities/reminder/reminder-execution.entity");
const reminder_occurrence_entity_1 = require("./entities/reminder/reminder-occurrence.entity");
const reminder_entity_1 = require("./entities/reminder/reminder.entity");
const routine_block_entity_1 = require("./entities/routine/routine-block.entity");
const routine_item_entity_1 = require("./entities/routine/routine-item.entity");
const routine_tasks_entity_1 = require("./entities/routine/routine-tasks.entity");
const routine_entity_1 = require("./entities/routine/routine.entity");
const symptom_reminder_link_entity_1 = require("./entities/symptom/symptom-reminder-link.entity");
const symptom_entity_1 = require("./entities/symptom/symptom.entity");
const symptomAlias_entity_1 = require("./entities/symptom/symptomAlias.entity");
const symptomCategory_entity_1 = require("./entities/symptom/symptomCategory.entity");
const symptomLog_entity_1 = require("./entities/symptom/symptomLog.entity");
const symptomLogItem_entity_1 = require("./entities/symptom/symptomLogItem.entity");
const symptomPlan_entity_1 = require("./entities/symptom/symptomPlan.entity");
const symptomPlanItem_entity_1 = require("./entities/symptom/symptomPlanItem.entity");
const patient_health_log_entity_1 = require("./entities/tracking/patient-health-log.entity");
const patient_symptom_entity_1 = require("./entities/tracking/patient-symptom.entity");
const patient_vital_entity_1 = require("./entities/tracking/patient-vital.entity");
const caregiver_invite_entity_1 = require("./entities/user-profiles/caregiver-invite.entity");
const caregiver_entity_1 = require("./entities/user-profiles/caregiver.entity");
const patient_caregiver_audit_logs_entity_1 = require("./entities/user-profiles/patient-caregiver-audit-logs.entity");
const patient_caregiver_entity_1 = require("./entities/user-profiles/patient-caregiver.entity");
const patient_entity_1 = require("./entities/user-profiles/patient.entity");
const pharmacist_entity_1 = require("./entities/user-profiles/pharmacist.entity");
dotenv.config();
/**
 * Centralised entity list. Keeping this list explicit (rather than
 * `autoLoadEntities: true`) lets the TypeORM CLI discover all
 * entities without booting the NestJS app, which is essential for
 * `migration:generate` and `migration:run` in CI.
 */
exports.ENTITIES = [
    activity_daily_stats_entity_1.ActivityDailyStats,
    activity_log_entity_1.ActivityLog,
    activity_plan_entity_1.ActivityPlan,
    activity_reminder_link_entity_1.ActivityReminderLink,
    activity_template_entity_1.ActivityTemplate,
    reminder_interaction_entity_1.ReminderInteraction,
    medical_audit_log_entity_1.MedicalAuditLog,
    user_session_entity_1.UserSession,
    user_verification_token_entity_1.UserVerificationToken,
    user_entity_1.User,
    chat_conversation_entity_1.ChatConversation,
    chat_message_entity_1.ChatMessage,
    conversation_participant_entity_1.ConversationParticipant,
    connection_entity_1.Connection,
    connectionAudit_entity_1.ConnectionAudit,
    connectionRequest_entity_1.ConnectionRequest,
    measurement_definition_entity_1.MeasurementDefinition,
    measurement_plan_entity_1.MeasurementPlan,
    measurement_recipient_entity_1.MeasurementRecipient,
    measurement_record_component_entity_1.MeasurementRecordComponent,
    measurement_record_entity_1.MeasurementRecord,
    measurement_unit_entity_1.MeasurementUnit,
    drug_interaction_entity_1.DrugInteraction,
    medication_adherence_entity_1.MedicationAdherence,
    medication_catalog_entity_1.MedicationCatalog,
    medication_category_entity_1.MedicationCategory,
    medication_intake_log_entity_1.MedicationIntakeLog,
    medication_inventory_entity_1.MedicationInventory,
    medication_plan_entity_1.MedicationPlan,
    medication_streak_entity_1.MedicationStreak,
    medication_entity_1.Medication,
    patient_medication_entity_1.PatientMedication,
    refill_request_entity_1.RefillRequest,
    notification_attempt_entity_1.NotificationAttempt,
    notification_preferences_entity_1.NotificationPreferences,
    notification_template_entity_1.NotificationTemplate,
    notification_entity_1.Notification,
    pharmacy_branch_entity_1.PharmacyBranch,
    pharmacy_inventory_entity_1.PharmacyInventory,
    pharmacy_entity_1.Pharmacy,
    prescription_item_entity_1.PrescriptionItem,
    prescription_entity_1.Prescription,
    idempotency_key_entity_1.ApiIdempotencyKey,
    reminder_execution_entity_1.ReminderExecution,
    reminder_occurrence_entity_1.ReminderOccurrence,
    reminder_entity_1.Reminder,
    routine_block_entity_1.RoutineBlock,
    routine_item_entity_1.RoutineItem,
    routine_tasks_entity_1.RoutineTask,
    routine_entity_1.Routine,
    symptom_reminder_link_entity_1.SymptomReminderLink,
    symptom_entity_1.Symptom,
    symptomAlias_entity_1.SymptomAlias,
    symptomCategory_entity_1.SymptomCategory,
    symptomLog_entity_1.SymptomLog,
    symptomLogItem_entity_1.SymptomLogItem,
    symptomPlan_entity_1.SymptomPlan,
    symptomPlanItem_entity_1.SymptomPlanItem,
    patient_health_log_entity_1.PatientHealthLog,
    patient_symptom_entity_1.PatientSymptom,
    patient_vital_entity_1.PatientVital,
    caregiver_invite_entity_1.CaregiverInvite,
    caregiver_entity_1.Caregiver,
    patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog,
    patient_caregiver_entity_1.PatientCaregiver,
    patient_entity_1.Patient,
    pharmacist_entity_1.Pharmacist,
];
exports.dataSourceOptions = {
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
    entities: exports.ENTITIES,
    // Migrations are stored in `src/migrations/` (development) or
    // `dist/migrations/` (production). The TypeORM CLI looks for
    // `*.ts` files in dev and `*.js` in prod.
    migrations: [__dirname + '/migrations/*.{ts,js}'],
    // Migrations table name (canonical, predictable).
    migrationsTableName: 'typeorm_migrations',
    // Logging: keep CLI output readable. Use 'error' for prod,
    // override via env if needed.
    logging: process.env.DB_LOGGING === 'true' ? 'all' : ['error', 'migration', 'schema'],
    // Connection pool defaults. Phase 2 / DBCONN-01.
    extra: {
        max: Number(process.env.DB_POOL_MAX) || 10,
        idleTimeoutMillis: Number(process.env.DB_POOL_IDLE_MS) || 30000,
        connectionTimeoutMillis: Number(process.env.DB_POOL_ACQUIRE_MS) || 5000,
        // Statement timeout (ms) — prevents runaway queries.
        statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS) || 30000,
    },
};
const dataSource = new typeorm_1.DataSource(exports.dataSourceOptions);
exports.default = dataSource;
