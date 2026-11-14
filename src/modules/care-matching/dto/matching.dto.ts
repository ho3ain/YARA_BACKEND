import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { SafetyAnswerSignalDto } from '../../safety/dto/safety.dto';
import { CARE_REQUEST_MODES } from '../matching.constants';

export class UpsertOperationalProfileDto {
  @ApiProperty()
  @IsBoolean()
  accepting_requests: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsIn(['text_consultation', 'phone_consultation', 'video_consultation'], {
    each: true,
  })
  allowed_modalities?: string[];

  @ApiPropertyOptional({ type: [String], example: ['IR'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowed_country_codes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  advisory_max_active_cases?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsIn(['under_18', '18_39', '40_64', '65_plus'], { each: true })
  supported_age_bands?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  supported_languages?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requires_verified_specialty_for_topics?: boolean;

  @ApiPropertyOptional({
    description: 'Provider service city for geography restriction (Stage 1)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  service_city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  service_location_note?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowed_service_type_keys?: string[];
}

export class AvailabilityWindowItemDto {
  @ApiProperty({ minimum: 0, maximum: 6 })
  @IsInt()
  @Min(0)
  @Max(6)
  weekday: number;

  @ApiProperty({ minimum: 0, maximum: 1439 })
  @IsInt()
  @Min(0)
  @Max(1439)
  start_minute: number;

  @ApiProperty({ minimum: 1, maximum: 1440 })
  @IsInt()
  @Min(1)
  @Max(1440)
  end_minute: number;

  @ApiPropertyOptional({ default: 'any' })
  @IsOptional()
  @IsIn([
    'any',
    'text_consultation',
    'phone_consultation',
    'video_consultation',
  ])
  modality?: string;
}

export class ReplaceAvailabilityWindowsDto {
  @ApiProperty({ type: [AvailabilityWindowItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AvailabilityWindowItemDto)
  windows: AvailabilityWindowItemDto[];
}

export class AvailabilitySlotItemDto {
  @ApiPropertyOptional({ default: 'text_consultation' })
  @IsOptional()
  @IsIn(['text_consultation', 'phone_consultation', 'video_consultation'])
  modality?: string;

  @ApiProperty()
  @IsDateString()
  starts_at: string;

  @ApiProperty()
  @IsDateString()
  ends_at: string;
}

export class CreateAvailabilitySlotsDto {
  @ApiProperty({ type: [AvailabilitySlotItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AvailabilitySlotItemDto)
  slots: AvailabilitySlotItemDto[];
}

export class CreateCareRequestDto {
  @ApiProperty({ enum: CARE_REQUEST_MODES })
  @IsIn([...CARE_REQUEST_MODES])
  request_mode: (typeof CARE_REQUEST_MODES)[number];

  @ApiPropertyOptional({ enum: ['doctor', 'pharmacist', 'any_eligible'] })
  @IsOptional()
  @IsIn(['doctor', 'pharmacist', 'any_eligible'])
  requested_provider_type?: 'doctor' | 'pharmacist' | 'any_eligible';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  target_provider_user_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  target_public_profile_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  intake_session_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  topic_id?: string;

  @ApiPropertyOptional({
    enum: [
      'text_consultation',
      'phone_consultation',
      'video_consultation',
      'in_person',
      'unsure',
    ],
    default: 'text_consultation',
  })
  @IsOptional()
  @IsIn([
    'text_consultation',
    'phone_consultation',
    'video_consultation',
    'in_person',
    'unsure',
  ])
  service_modality?: string;

  @ApiProperty({ example: 'IR' })
  @IsString()
  @MinLength(2)
  @MaxLength(8)
  physical_country_code: string;

  @ApiPropertyOptional({
    description: 'Patient physical city for geography restriction (Stage 1)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  physical_city?: string;

  @ApiPropertyOptional({ default: 'fa' })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  preferred_language?: string;

  @ApiPropertyOptional({
    description:
      'Mandatory language required by patient to communicate safely (enforced as Stage 1 Hard Filter)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  required_language?: string;

  @ApiPropertyOptional({
    enum: ['under_18', '18_39', '40_64', '65_plus'],
  })
  @IsOptional()
  @IsIn(['under_18', '18_39', '40_64', '65_plus'])
  patient_age_band?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  required_specialty_key?: string;

  @ApiPropertyOptional({
    description:
      'Patient acknowledgment of Pre-Intake emergency 115 & Iran scope warning',
  })
  @IsOptional()
  @IsBoolean()
  pre_intake_acknowledged?: boolean;

  @ApiPropertyOptional({
    enum: ['routine', 'urgent', 'unsure', 'emergency_flagged'],
    default: 'routine',
  })
  @IsOptional()
  @IsIn(['routine', 'urgent', 'unsure', 'emergency_flagged'])
  urgency_declared?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  patient_preferences?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emergency_red_flags?: string[];

  @ApiPropertyOptional({ type: [SafetyAnswerSignalDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SafetyAnswerSignalDto)
  answers?: SafetyAnswerSignalDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  preferred_slot_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  auto_evaluate?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  medication_context_requested?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  health_record_context_requested?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotency_key?: string;
}

export class EvaluateCareRequestDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emergency_red_flags?: string[];

  @ApiPropertyOptional({ type: [SafetyAnswerSignalDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SafetyAnswerSignalDto)
  answers?: SafetyAnswerSignalDto[];

  @ApiPropertyOptional({
    enum: ['routine', 'urgent', 'unsure', 'emergency_flagged'],
  })
  @IsOptional()
  @IsIn(['routine', 'urgent', 'unsure', 'emergency_flagged'])
  urgency_declared?: string;
}

export class SelectShortlistCandidateDto {
  @ApiProperty()
  @IsUUID()
  provider_user_id: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  slot_id?: string;
}

export class ProviderRespondOfferDto {
  @ApiProperty({ enum: ['ACCEPT', 'DECLINE'] })
  @IsIn(['ACCEPT', 'DECLINE'])
  decision: 'ACCEPT' | 'DECLINE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class PatientConfirmOfferDto {
  @ApiProperty({ enum: ['CONFIRM', 'DECLINE'] })
  @IsIn(['CONFIRM', 'DECLINE'])
  decision: 'CONFIRM' | 'DECLINE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class CancelCareRequestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class UpdateMatchingPolicyDto {
  @ApiProperty({ enum: ['doctor', 'pharmacist'] })
  @IsIn(['doctor', 'pharmacist'])
  provider_type: 'doctor' | 'pharmacist';

  @ApiPropertyOptional({ default: 'IR' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  country_code?: string;

  @ApiProperty()
  @IsObject()
  config: Record<string, unknown>;
}

export class StartCareSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  payment_order_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  acknowledge_data_sharing_scope?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  data_sharing_confirmed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  require_payment_verification?: boolean;
}

// ── Phase 3 Final Gap Closure: update preferences, cancel assignment ───
export class UpdateCareRequestPreferencesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(12)
  preferred_language?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(12)
  required_language?: string;

  @ApiPropertyOptional({
    enum: ['under_18', '18_39', '40_64', '65_plus'],
  })
  @IsOptional()
  @IsIn(['under_18', '18_39', '40_64', '65_plus'])
  patient_age_band?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  required_specialty_key?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  patient_preferences?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  preferred_slot_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  physical_city?: string;
}

export class CancelAssignmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
