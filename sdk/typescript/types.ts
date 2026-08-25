/**
 * Salamat API SDK — TypeScript Types (Phase 4D / P4-SDK-01).
 *
 * These types are derived from the OpenAPI spec at
 * `openapi/openapi-v1.yaml`. They are the canonical types
 * for the React Native frontend.
 *
 * IMPORTANT:
 *   - These types are GENERATED. Do not edit by hand. If a change
 *     is needed, update the DTOs and regenerate.
 *   - Re-generate via: `npm run openapi:build` (when DB is available)
 *   - This file is hand-curated from the spec to allow frontend
 *     development BEFORE the full auto-generation pipeline is live.
 *
 * Version: 1.0.0
 * Last updated: 2026-08-24
 */

// =====================================================================
// Primitives
// =====================================================================

export type UUID = string;
export type ISODate = string; // YYYY-MM-DD
export type ISODateTime = string; // YYYY-MM-DDTHH:mm:ss.sssZ
export type Email = string;
export type HHmm = string; // HH:mm
export type DecimalAsString = string; // String for precision


// =====================================================================
// Auth
// =====================================================================

export type UserRole = 'patient' | 'caregiver' | 'pharmacist' | 'doctor' | 'admin' | 'support';

export interface LoginDto {
  email: Email;
  password: string; // minLength: 8
}

export interface RegisterDto {
  email: Email;
  phone_number: string; // E.164
  password: string; // minLength: 8, must contain upper/lower/digit/special
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  user: AuthUser;
}

export interface AuthUser {
  user_id: UUID;
  email: Email;
  role: UserRole;
  onboarding_completed?: boolean;
  preferred_language?: string;
}

export interface RefreshTokenDto {
  refresh_token: string;
}

export interface AcceptTermsDto {
  termsVersion: string;
}

export interface UpdateUserDto {
  preferred_language?: string;
}

// =====================================================================
// Error Response
// =====================================================================

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'TOO_MANY_REQUESTS'
  | 'NOT_IMPLEMENTED'
  | 'INTERNAL_ERROR'
  | 'SERVICE_UNAVAILABLE'
  | 'UNPROCESSABLE_ENTITY'
  | string; // forward-compat for future codes

export interface ErrorResponse {
  code: ErrorCode;
  message: string;
  status: number;
  correlation_id: UUID;
  path: string;
  timestamp: ISODateTime;
  details?: {
    validation_errors?: string[];
    [key: string]: unknown;
  };
}

// =====================================================================
// Medication
// =====================================================================

export interface Medication {
  medication_id: UUID;
  name: string;
  generic_name?: string;
  description?: string;
  brand_name?: string;
  manufacturer?: string;
  dosage_form?: string;
  strength?: string;
  image_url?: string;
  warnings?: string[];
  category?: string;
  category_id?: UUID;
}

export interface CreateMedicationDto {
  name: string;
  generic_name?: string;
  description?: string;
  brand_name?: string;
  manufacturer?: string;
  dosage_form?: string;
  strength?: string;
  image_url?: string;
  warnings?: string[];
  category?: string;
  category_id?: UUID;
}

export type UpdateMedicationDto = Partial<CreateMedicationDto>;

export interface PatientMedication {
  patient_medication_id: UUID;
  medication_id: UUID;
  patient_id?: UUID;
  custom_name?: string;
  is_active: boolean;
  created_at?: ISODateTime;
  updated_at?: ISODateTime;
}

export interface CreatePatientMedicationDto {
  medication_id: UUID;
  custom_name?: string;
  is_active?: boolean;
}

export interface UpdatePatientMedicationDto {
  custom_name?: string;
  is_active?: boolean;
  medication_id?: UUID;
}

export interface MedicationInventory {
  inventory_id: UUID;
  patient_medication_id: UUID;
  initial_count: number;
  remaining_count: number;
  refill_threshold?: number;
  refill_in_progress?: boolean;
  last_updated_count?: ISODateTime;
}

export interface CreateMedicationInventoryDto {
  patient_medication_id: UUID;
  initial_count: number;
  remaining_count?: number;
  refill_threshold?: number;
}

export type MedicationIntakeStatus =
  | 'TAKEN'
  | 'SKIPPED'
  | 'LATE'
  | 'SNOOZED'
  | 'MISSED';

export interface MedicationIntakeLog {
  intake_log_id: UUID;
  patient_medication_id: UUID;
  medication_plan_id?: UUID;
  scheduled_time?: ISODateTime;
  taken_at?: ISODateTime;
  expected_at?: ISODateTime;
  status: MedicationIntakeStatus;
  dose_taken?: number;
  note?: string;
}

export interface RecordIntakeDto {
  patient_medication_id: UUID;
  medication_plan_id?: UUID;
  scheduled_time?: ISODateTime;
  taken_at?: ISODateTime;
  expected_at?: ISODateTime;
  status?: MedicationIntakeStatus;
  dose_taken?: number;
  note?: string;
}

export type MedicationPlanType =
  | 'DAILY'
  | 'WEEKLY_DAYS'
  | 'INTERVAL'
  | 'CYCLIC'
  | 'AS_NEEDED'
  | 'MULTIPLE_TIMES_DAILY';

export type MedicationIntervalUnit = 'DAY' | 'HOUR' | 'WEEK';

export interface MedicationPlan {
  plan_id: UUID;
  patient_medication_id: UUID;
  plan_type: MedicationPlanType;
  start_date?: ISODate;
  end_date?: ISODate;
  frequency_count?: number;
  frequency_unit?: MedicationIntervalUnit;
  specific_days?: string[];
  time_of_day?: HHmm[];
  cycle_on_days?: number;
  cycle_off_days?: number;
  condition?: string;
  quantity_per_dose?: string;
}

export interface CreateMedicationPlanDto {
  patient_medication_id: UUID;
  start_date?: ISODate;
  end_date?: ISODate;
  plan_type: MedicationPlanType;
  frequency_count?: number;
  frequency_unit?: MedicationIntervalUnit;
  specific_days?: string[];
  time_of_day?: HHmm[];
  cycle_on_days?: number;
  cycle_off_days?: number;
  condition?: string;
  quantity_per_dose?: string;
}

export type UpdateMedicationPlanDto = Partial<CreateMedicationPlanDto>;

export interface RefillRequest {
  refill_request_id: UUID;
  patient_medication_id: UUID;
  pharmacy_id?: UUID | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  note?: string;
  created_at: ISODateTime;
}

export interface CreateRefillRequestDto {
  patient_medication_id: UUID;
  pharmacy_id?: UUID | null;
  note?: string;
}

export interface DrugInteraction {
  medication_a_id: UUID;
  medication_b_id: UUID;
  severity: 'mild' | 'moderate' | 'severe';
  description: string;
}

export interface AdherenceReport {
  taken: number;
  missed: number;
  late: number;
  total: number;
  score: number; // 0-100
}

// =====================================================================
// Measurement
// =====================================================================

export interface MeasurementDefinition {
  measurement_definition_id: UUID;
  display_name: string;
  slug?: string;
  description?: string;
  is_active?: boolean;
  is_popular?: boolean;
}

export type MeasurementFrequencyType = 'DAILY' | 'WEEKLY_DAYS' | 'INTERVAL' | 'AS_NEEDED';

export interface MeasurementPlan {
  plan_id: UUID;
  patient_id: UUID;
  measurement_definition_id: UUID;
  frequency_type: MeasurementFrequencyType;
  every_x_days?: number;
  week_days?: number[];
  times_of_day?: HHmm[];
  selected_unit_code: string;
  target_config?: Record<string, unknown>;
  reminder_enabled?: boolean;
}

export interface CreateMeasurementPlanDto {
  patient_id?: UUID;
  measurement_definition_id: UUID;
  frequency_type: MeasurementFrequencyType;
  every_x_days?: number;
  week_days?: number[];
  times_of_day?: HHmm[];
  selected_unit_code: string;
  target_config?: Record<string, unknown>;
  reminder_enabled?: boolean;
}

export interface MeasurementRecordComponent {
  component_key: string;
  value: number;
}

export type MeasurementSource = 'MANUAL' | 'DEVICE' | 'IMPORTED';

export interface MeasurementRecord {
  record_id: UUID;
  patient_id?: UUID;
  measurement_definition_id: UUID;
  measurement_plan_id?: UUID;
  source: MeasurementSource;
  entered_unit_code: string;
  note?: string;
  components: MeasurementRecordComponent[];
  created_at?: ISODateTime;
}

export interface CreateMeasurementRecordDto {
  patient_id?: UUID;
  measurement_definition_id: UUID;
  measurement_plan_id?: UUID;
  source: MeasurementSource;
  entered_unit_code: string;
  note?: string;
  components: MeasurementRecordComponent[];
}

// =====================================================================
// Activity
// =====================================================================

export type ActivityFrequencyType =
  | 'DAILY'
  | 'WEEKLY_DAYS'
  | 'EVERY_X_DAYS'
  | 'X_TIMES_PER_DAY'
  | 'AS_NEEDED';

export type ActivityLogStatus = 'COMPLETED' | 'SKIPPED' | 'PARTIAL';

export interface ActivityPlan {
  plan_id: UUID;
  patient_id?: UUID;
  template_id?: UUID;
  custom_name?: string;
  frequency_type: ActivityFrequencyType;
  frequency_config?: Record<string, unknown>;
  is_active?: boolean;
}

export interface CreateActivityPlanDto {
  patient_id?: UUID;
  template_id?: UUID;
  custom_name?: string;
  frequency_type: ActivityFrequencyType;
  frequency_config?: Record<string, unknown>;
}

export interface UpdateActivityPlanDto {
  frequency_type?: ActivityFrequencyType;
  frequency_config?: Record<string, unknown>;
  active?: boolean;
}

export interface ActivityLog {
  log_id: UUID;
  activity_plan_id: UUID;
  patient_id?: UUID;
  value?: number;
  unit?: string;
  status?: ActivityLogStatus;
  logged_at?: ISODateTime;
}

export interface LogActivityDto {
  activity_plan_id: UUID;
  patient_id?: UUID;
  value?: number;
  unit?: string;
  status?: ActivityLogStatus;
}

export interface ActivityDailyStats {
  stats_id: UUID;
  patient_id: UUID;
  activity_plan_id: UUID;
  date: ISODate;
  total_value?: number;
  completion_count?: number;
  skipped_count?: number;
  missed_count?: number;
  expected_count?: number;
  completed?: boolean;
}

// =====================================================================
// Symptom
// =====================================================================

export interface SymptomDefinition {
  symptom_id: UUID;
  name?: string;
  slug?: string;
  description?: string;
  category?: string;
}

export type SymptomFrequencyType = 'DAILY' | 'WEEKLY' | 'AS_NEEDED' | 'CUSTOM';

export interface SymptomPlan {
  plan_id: UUID;
  patient_id?: UUID;
  frequency_type: SymptomFrequencyType;
  frequency_config?: Record<string, unknown>;
  default_baseline?: number; // 0-10
  start_date: ISODate;
  end_date?: ISODate | null;
  is_active?: boolean;
}

export interface SymptomPlanItemInput {
  symptom_id: UUID;
  baseline?: number; // 0-10
}

export interface CreateSymptomPlanDto {
  patient_id?: UUID;
  frequency_type: SymptomFrequencyType;
  frequency_config?: Record<string, unknown>;
  default_baseline?: number;
  start_date: ISODate;
  end_date?: ISODate;
  symptoms: SymptomPlanItemInput[];
}

export interface UpdateSymptomPlanDto {
  frequency_type?: SymptomFrequencyType;
  frequency_config?: Record<string, unknown>;
  default_baseline?: number;
  active?: boolean;
}

export interface SymptomLogItem {
  symptom_id: UUID;
  severity: number; // 0-10
}

export interface SymptomLog {
  log_id: UUID;
  plan_id: UUID;
  patient_id?: UUID;
  log_day?: ISODate;
  mood_score?: number; // 0-10
  note?: string;
  items: SymptomLogItem[];
}

export interface CreateSymptomLogDto {
  plan_id: UUID;
  mood_score?: number;
  note?: string;
  items: SymptomLogItem[];
}

// =====================================================================
// Routine
// =====================================================================

export type RoutineStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'ARCHIVED';

export interface Routine {
  id: UUID;
  patient_id: UUID;
  owner_user_id?: UUID;
  title: string;
  description?: string;
  start_date?: ISODate | null;
  end_date?: ISODate | null;
  timezone?: string;
  is_template?: boolean;
  status: RoutineStatus;
}

export interface CreateRoutineDto {
  patient_id: UUID;
  title: string;
  description?: string;
  start_date?: ISODate;
  end_date?: ISODate;
  timezone?: string;
  is_template?: boolean;
}

export interface UpdateRoutineDto {
  title?: string;
  description?: string;
  start_date?: ISODate;
  end_date?: ISODate;
}

export interface RoutineBlock {
  id: UUID;
  routine_id: UUID;
  title: string;
  order_index?: number;
}

export interface CreateBlockDto {
  title: string;
  order_index?: number;
}

export type RoutineItemType = 'MEDICATION' | 'ACTIVITY' | 'MEASUREMENT' | 'SYMPTOM' | 'CUSTOM';
export type ScheduleType = 'FIXED_TIME' | 'INTERVAL' | 'RELATIVE' | 'AS_NEEDED';

export interface RoutineItem {
  id: UUID;
  block_id: UUID;
  item_type: RoutineItemType;
  reference_id?: UUID | null;
  schedule_type: ScheduleType;
  schedule_config: Record<string, unknown>;
  duration_minutes?: number;
  instructions?: string;
  order_index?: number;
}

export interface CreateItemDto {
  item_type: RoutineItemType;
  reference_id?: UUID;
  schedule_type: ScheduleType;
  schedule_config: Record<string, unknown>;
  duration_minutes?: number;
  instructions?: string;
  order_index?: number;
}

// =====================================================================
// Reminder
// =====================================================================

export type ReminderStatus = 'ACTIVE' | 'PAUSED' | 'CANCELLED' | 'EXPIRED';

export type ReminderEntityType =
  | 'medication'
  | 'medication_intake'
  | 'routine_item'
  | 'medication_refill'
  | 'measurement'
  | 'activity'
  | 'symptom'
  | 'prescription'
  | 'appointment';

export interface Reminder {
  reminder_id: UUID;
  patient_id?: UUID | null;
  created_by_user_id?: UUID | null;
  entity_type: string;
  entity_id: UUID;
  schedule_config: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  timezone?: string;
  status: ReminderStatus;
  next_trigger_at?: ISODateTime | null;
  last_triggered_at?: ISODateTime | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface CreateReminderDto {
  patient_id?: UUID;
  created_by_user_id?: UUID;
  entity_type: string;
  entity_id: UUID;
  schedule_config: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  timezone?: string;
}

export interface UpdateReminderDto {
  schedule_config?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  timezone?: string;
}

// =====================================================================
// Notification
// =====================================================================

export type NotificationChannel = 'SMS' | 'EMAIL' | 'PUSH' | 'IN_APP';

export type NotificationStatus =
  | 'pending'
  | 'queued'
  | 'sent'
  | 'failed'
  | 'dead_lettered';

export interface Notification {
  notification_id: UUID;
  user_id: UUID;
  template_id?: UUID;
  custom_subject?: string;
  custom_body?: string;
  channel: NotificationChannel;
  status: NotificationStatus;
  medication_plan_id?: UUID;
  patient_medication_id?: UUID;
  created_at: ISODateTime;
  sent_at?: ISODateTime;
  delivered_at?: ISODateTime;
}

export interface CreateNotificationDto {
  user_id: UUID;
  template_id?: UUID;
  custom_subject?: string;
  custom_body?: string;
  channels?: NotificationChannel[];
  medication_plan_id?: UUID;
  patient_medication_id?: UUID;
}

export interface NotificationResponse {
  notification_id: UUID;
  user_id: UUID;
  custom_subject?: string;
  custom_body?: string;
  channel: NotificationChannel;
  status: NotificationStatus;
  created_at: ISODateTime;
  sent_at?: ISODateTime;
  delivered_at?: ISODateTime;
}

export interface UpdateNotificationStatusDto {
  status: NotificationStatus | 'read';
}

export interface NotificationPreferences {
  user_id?: UUID;
  email_enabled?: boolean;
  push_enabled?: boolean;
  sms_enabled?: boolean;
}

export interface UpdateNotificationPreferencesDto {
  email_enabled?: boolean;
  push_enabled?: boolean;
  sms_enabled?: boolean;
}

// =====================================================================
// Prescription
// =====================================================================

export type PrescriptionStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'CONVERTED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'FILLED';

export interface PrescriptionItem {
  medication_id: UUID;
  quantity: number;
  dosage: string;
  frequency_per_day?: number;
  duration_days?: number;
  suggested_times?: HHmm[];
  instructions?: string;
  duration?: string;
}

export interface Prescription {
  prescription_id: UUID;
  patient_id: UUID;
  pharmacy_id?: UUID | null;
  doctor_name?: string;
  doctor_license?: string;
  prescription_date: ISODate;
  status: PrescriptionStatus;
  notes?: string;
  idempotency_key?: string;
  items: PrescriptionItem[];
  created_at?: ISODateTime;
  updated_at?: ISODateTime;
}

export interface CreatePrescriptionDto {
  patient_id: UUID;
  pharmacy_id?: UUID;
  doctor_name?: string;
  doctor_license?: string;
  prescription_date: ISODate;
  notes?: string;
  idempotency_key?: string;
  items: PrescriptionItem[];
}

export interface DetectRefillDto {
  thresholdPercentage?: number;
  thresholdCount?: number;
  patientId?: UUID;
}

// =====================================================================
// Pharmacy
// =====================================================================

export interface Pharmacy {
  pharmacy_id: UUID;
  name: string;
  address?: string;
  phone_number?: string;
  email?: Email;
  latitude?: number;
  longitude?: number;
  license_number: string;
  is_active?: boolean;
}

export interface CreatePharmacyDto {
  name: string;
  address?: string;
  phone_number?: string;
  email?: Email;
  latitude?: number;
  longitude?: number;
  license_number: string;
  is_active?: boolean;
}

export interface UpdatePharmacyDto {
  name?: string;
  address?: string;
  phone_number?: string;
  email?: Email;
  latitude?: number;
  longitude?: number;
  is_active?: boolean;
}

export interface PharmacyBranch {
  branch_id: UUID;
  pharmacy_id: UUID;
  branch_name: string;
  address?: string;
  phone_number?: string;
  latitude?: number;
  longitude?: number;
}

export interface CreatePharmacyBranchDto {
  pharmacy_id: UUID;
  branch_name: string;
  address?: string;
  phone_number?: string;
  latitude?: number;
  longitude?: number;
}

// =====================================================================
// User Profile
// =====================================================================

export interface Patient {
  patient_id: UUID;
  user_id?: UUID;
  first_name: string;
  last_name: string;
  date_of_birth?: ISODate;
  gender?: string;
  profile_picture_url?: string;
  preferred_language?: string;
  timezone?: string;
  nickname?: string;
  avatar_color?: string;
  avatar_icon?: string;
}

export interface UpdatePatientProfileDto {
  first_name?: string;
  last_name?: string;
  date_of_birth?: ISODate;
  gender?: string;
  profile_picture_url?: string;
  preferred_language?: string;
  timezone?: string;
  nickname?: string;
  avatar_color?: string;
  avatar_icon?: string;
}

export interface Caregiver {
  caregiver_id: UUID;
  user_id?: UUID;
  first_name: string;
  last_name: string;
  relationship_to_patient?: string;
  profile_picture_url?: string;
}

export interface UpdateCaregiverProfileDto {
  first_name?: string;
  last_name?: string;
  relationship_to_patient?: string;
  profile_picture_url?: string;
}

export interface Pharmacist {
  pharmacist_id: UUID;
  user_id?: UUID;
  first_name: string;
  last_name: string;
  license_number?: string;
  profile_picture_url?: string;
  pharmacy_id?: UUID | null;
}

export interface UpdatePharmacistProfileDto {
  first_name?: string;
  last_name?: string;
  license_number?: string;
  profile_picture_url?: string;
  pharmacy_id?: UUID | null;
}

export type CaregiverPermission =
  | 'VIEW_ROUTINES'
  | 'EDIT_ROUTINES'
  | 'VIEW_MEDICATIONS'
  | 'EDIT_MEDICATIONS'
  | 'VIEW_SYMPToms'
  | 'EDIT_SYMPToms'
  | 'VIEW_ACTIVITIES'
  | 'EDIT_ACTIVITIES'
  | 'VIEW_MEASUREMENTS'
  | 'EDIT_MEASUREMENTS'
  | 'VIEW_REMINDERS'
  | 'EDIT_REMINDERS'
  | 'VIEW_PRESCRIPTIONS';

export interface PatientCaregiver {
  patient_caregiver_id: UUID;
  patient_id: UUID;
  caregiver_id: UUID;
  permissions: CaregiverPermission[];
  deleted_at?: ISODateTime | null;
  created_at?: ISODateTime;
}

export interface AddPatientCaregiverDto {
  caregiver_id: UUID;
  permissions: CaregiverPermission[];
}

export interface UpdatePatientCaregiverPermissionsDto {
  permissions: CaregiverPermission[];
}

export interface CaregiverInvite {
  invite_id: UUID;
  email: Email;
  permissions: CaregiverPermission[];
  expires_at: ISODateTime;
  accepted_at?: ISODateTime | null;
}

export interface InviteCaregiverDto {
  email: Email;
  permissions?: CaregiverPermission[];
}

// =====================================================================
// Pagination
// =====================================================================

export interface PaginationParams {
  page?: number; // 1-based, default 1
  limit?: number; // 1-100, default 20
}
