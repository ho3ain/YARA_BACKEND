/**
 * Salamat API SDK — Main Entry Point (Phase 4D / P4-SDK-01).
 *
 * Re-exports the client, types, and error class.
 */

// Client
export { SalamatClient, SalamatError, createClient } from './client';
export type { ClientConfig, RequestOptions } from './client';

// Types
export type {
  // Primitives
  UUID,
  ISODate,
  ISODateTime,
  Email,
  HHmm,
  DecimalAsString,
  // Auth
  UserRole,
  LoginDto,
  RegisterDto,
  LoginResponse,
  AuthUser,
  RefreshTokenDto,
  AcceptTermsDto,
  UpdateUserDto,
  // Errors
  ErrorCode,
  ErrorResponse,
  // Medication
  Medication,
  CreateMedicationDto,
  UpdateMedicationDto,
  PatientMedication,
  CreatePatientMedicationDto,
  UpdatePatientMedicationDto,
  MedicationInventory,
  CreateMedicationInventoryDto,
  MedicationIntakeStatus,
  MedicationIntakeLog,
  RecordIntakeDto,
  MedicationPlanType,
  MedicationIntervalUnit,
  MedicationPlan,
  CreateMedicationPlanDto,
  UpdateMedicationPlanDto,
  RefillRequest,
  CreateRefillRequestDto,
  DrugInteraction,
  AdherenceReport,
  // Measurement
  MeasurementDefinition,
  MeasurementFrequencyType,
  MeasurementPlan,
  CreateMeasurementPlanDto,
  MeasurementRecordComponent,
  MeasurementSource,
  MeasurementRecord,
  CreateMeasurementRecordDto,
  // Activity
  ActivityFrequencyType,
  ActivityLogStatus,
  ActivityPlan,
  CreateActivityPlanDto,
  UpdateActivityPlanDto,
  ActivityLog,
  LogActivityDto,
  ActivityDailyStats,
  // Symptom
  SymptomDefinition,
  SymptomFrequencyType,
  SymptomPlan,
  SymptomPlanItemInput,
  CreateSymptomPlanDto,
  UpdateSymptomPlanDto,
  SymptomLogItem,
  SymptomLog,
  CreateSymptomLogDto,
  // Routine
  RoutineStatus,
  Routine,
  CreateRoutineDto,
  UpdateRoutineDto,
  RoutineBlock,
  CreateBlockDto,
  RoutineItemType,
  ScheduleType,
  RoutineItem,
  CreateItemDto,
  // Reminder
  ReminderStatus,
  ReminderEntityType,
  Reminder,
  CreateReminderDto,
  UpdateReminderDto,
  // Notification
  NotificationChannel,
  NotificationStatus,
  Notification,
  CreateNotificationDto,
  NotificationResponse,
  UpdateNotificationStatusDto,
  NotificationPreferences,
  UpdateNotificationPreferencesDto,
  // Prescription
  PrescriptionStatus,
  PrescriptionItem,
  Prescription,
  CreatePrescriptionDto,
  DetectRefillDto,
  // Pharmacy
  Pharmacy,
  CreatePharmacyDto,
  UpdatePharmacyDto,
  PharmacyBranch,
  CreatePharmacyBranchDto,
  // User Profile
  Patient,
  UpdatePatientProfileDto,
  Caregiver,
  UpdateCaregiverProfileDto,
  Pharmacist,
  UpdatePharmacistProfileDto,
  CaregiverPermission,
  PatientCaregiver,
  AddPatientCaregiverDto,
  UpdatePatientCaregiverPermissionsDto,
  CaregiverInvite,
  InviteCaregiverDto,
  // Pagination
  PaginationParams,
} from './types';
