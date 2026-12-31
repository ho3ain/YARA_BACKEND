import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class NewPatientDetailsDto {
  @ApiProperty({ minLength: 1, maxLength: 160 })
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  full_name!: string;

  @ApiPropertyOptional({ description: 'Optional national identifier for the dependent patient' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  national_id?: string;

  @ApiProperty({ minLength: 1, maxLength: 80 })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  guardian_relationship!: string;

  @ApiProperty({ description: 'Explicit legal-representation affirmation; false is rejected by the service' })
  @IsBoolean()
  legal_representation_acknowledged!: boolean;

  @ApiPropertyOptional({ description: 'Opaque client correlation id for a local-only recipient; not an identity or authorization grant' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  client_recipient_ref?: string;
}

export class CreateBookingHoldDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  provider_user_id!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  slot_id!: string;

  @ApiProperty({ description: 'Exact active, product-approved service for this hold' })
  @IsString()
  @MaxLength(80)
  service_type_key!: string;

  @ApiPropertyOptional({
    description: 'Idempotency key (also accepted via Idempotency-Key header)',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotency_key?: string;

  @ApiPropertyOptional({ enum: ['self', 'circle', 'new'], default: 'self' })
  @IsOptional()
  @IsIn(['self', 'circle', 'new'])
  subject_mode?: 'self' | 'circle' | 'new';

  @ApiPropertyOptional({ description: 'Subject patient user ID if booking for a care circle member' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  patient_user_id?: string;

  @ApiPropertyOptional({ description: 'Care circle connection ID granting booking consent' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  care_circle_connection_id?: string;

  @ApiPropertyOptional({ type: NewPatientDetailsDto, description: 'New patient details if acting as legal guardian' })
  @IsOptional()
  @ValidateNested()
  @Type(() => NewPatientDetailsDto)
  new_patient_details?: NewPatientDetailsDto;
}

export class InitiateBookingPaymentDto {
  @ApiPropertyOptional({
    description: 'Idempotency key (also accepted via Idempotency-Key header)',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotency_key?: string;
}

export class VerifyBookingPaymentDto {
  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  paymentReference!: string;

  /** Accepted for gateway return URLs; NEVER trusted as a success claim. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  authority?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  status?: string;

  /** Verified by the server-side gateway adapter; never trusted as success. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(512)
  signature?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  gatewayTimestamp?: string;
}

export class CancelBookingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RescheduleBookingDto {
  @ApiProperty()
  @IsUUID()
  new_slot_id!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RecordAttendanceDto {
  @ApiProperty({
    enum: [
      'PATIENT_JOINED',
      'PROVIDER_JOINED',
      'PATIENT_NO_SHOW',
      'PROVIDER_NO_SHOW',
      'PATIENT_DELAYED',
      'PROVIDER_DELAYED',
      'CONNECTION_INTERRUPTED',
      'CONNECTION_RECOVERED',
    ],
  })
  @IsIn([
    'PATIENT_JOINED',
    'PROVIDER_JOINED',
    'PATIENT_NO_SHOW',
    'PROVIDER_NO_SHOW',
    'PATIENT_DELAYED',
    'PROVIDER_DELAYED',
    'CONNECTION_INTERRUPTED',
    'CONNECTION_RECOVERED',
  ])
  event_type!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ScheduleExceptionItemDto {
  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  exception_date!: string;

  @ApiPropertyOptional({ enum: ['HOLIDAY', 'LEAVE', 'UNAVAILABLE'] })
  @IsOptional()
  @IsIn(['HOLIDAY', 'LEAVE', 'UNAVAILABLE'])
  exception_type?: 'HOLIDAY' | 'LEAVE' | 'UNAVAILABLE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ReplaceScheduleExceptionsDto {
  @ApiProperty({ type: [ScheduleExceptionItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleExceptionItemDto)
  exceptions!: ScheduleExceptionItemDto[];
}

export class GenerateSlotsDto {
  @ApiPropertyOptional({
    description: 'ISO date (YYYY-MM-DD) in the provider timezone',
  })
  @IsOptional()
  @IsDateString()
  from_date?: string;

  @ApiPropertyOptional({ default: 14, maximum: 60 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  days?: number;

  @ApiProperty({ description: 'Exact active, product-approved service whose policy drives generation' })
  @IsString()
  @MaxLength(80)
  service_type_key!: string;
}

export class AvailabilityQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'Active approved service; omit only for an unpriced operational calendar' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  service_type_key?: string;

  @ApiPropertyOptional({
    description: 'IANA timezone for display (defaults to provider timezone)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  display_timezone?: string;
}

export class CreatePromotionDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(40)
  code!: string;

  @ApiProperty({ enum: ['PERCENTAGE', 'FIXED_AMOUNT'] })
  @IsIn(['PERCENTAGE', 'FIXED_AMOUNT'])
  promotion_type!: 'PERCENTAGE' | 'FIXED_AMOUNT';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  value_bps?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  amount_minor?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  max_uses?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  starts_at?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  ends_at?: string;
}

export class CreateScheduleDiscountRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  provider_user_id?: string;

  @ApiProperty({ example: 'تخفیف شیفت صبح مطب' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  rule_name!: string;

  @ApiProperty({ enum: ['PERCENTAGE', 'FIXED_AMOUNT'] })
  @IsIn(['PERCENTAGE', 'FIXED_AMOUNT'])
  discount_type!: 'PERCENTAGE' | 'FIXED_AMOUNT';

  @ApiPropertyOptional({ example: 1000, description: '1000 = 10%' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  value_bps?: number;

  @ApiPropertyOptional({ example: 350000, description: 'In minor units (Rials)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  amount_minor?: number;

  @ApiPropertyOptional({ example: 'تخفیف ۱۰٪' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  badge_label?: string;

  @ApiPropertyOptional({ example: [0, 1, 2, 3, 4, 6] })
  @IsOptional()
  @IsArray()
  days_of_week?: number[];

  @ApiPropertyOptional({ example: '08:00' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  start_time?: string;

  @ApiPropertyOptional({ example: '12:00' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  end_time?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  starts_at?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  ends_at?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class CreatePolicyVersionDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  change_reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  config?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  discount_bps?: number;

  @ApiPropertyOptional({ enum: ['none', 'pro_first', 'promotion_first'] })
  @IsOptional()
  @IsIn(['none', 'pro_first', 'promotion_first'])
  stacking?: 'none' | 'pro_first' | 'promotion_first';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  cancellation_fee_minor?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  free_cancellation_until_minutes?: number;

  @ApiPropertyOptional({ enum: ['full', 'partial', 'none'] })
  @IsOptional()
  @IsIn(['full', 'partial', 'none'])
  refund_mode?: 'full' | 'partial' | 'none';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  reschedule_allowed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  reschedule_until_minutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  duration_minutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  buffer_before_minutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  buffer_after_minutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  hold_ttl_minutes?: number;

  @ApiPropertyOptional({ enum: ['prepayment', 'postpayment', 'deferred'] })
  @IsOptional()
  @IsIn(['prepayment', 'postpayment', 'deferred'])
  payment_timing?: 'prepayment' | 'postpayment' | 'deferred';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  service_type_id?: string;
}

export class ActivatePolicyDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ApproveRefundDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class RequestRefundDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  amount_minor!: number;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({
    description: 'Idempotency key (also accepted via Idempotency-Key header)',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotency_key?: string;
}

export class ConfirmPayoutDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  payment_reference!: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ReleasePayoutHoldDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class OpsListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  provider_user_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  patient_user_id?: string;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;
}

export class ScheduleBreakItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  weekday?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  break_date?: string;

  @ApiProperty({ example: 780, description: '13:00 = 780' })
  @IsInt()
  @Min(0)
  @Max(1440)
  start_minute!: number;

  @ApiProperty({ example: 840, description: '14:00 = 840' })
  @IsInt()
  @Min(0)
  @Max(1440)
  end_minute!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;
}

export class WeeklyScheduleWindowDto {
  @ApiProperty({ example: 0, description: '0=Sun, 1=Mon, ..., 6=Sat' })
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @ApiProperty({ example: 540, description: '09:00 = 540' })
  @IsInt()
  @Min(0)
  @Max(1440)
  start_minute!: number;

  @ApiProperty({ example: 1020, description: '17:00 = 1020' })
  @IsInt()
  @Min(0)
  @Max(1440)
  end_minute!: number;

  @ApiPropertyOptional({ default: 'any' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  modality?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ type: [ScheduleBreakItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleBreakItemDto)
  breaks?: ScheduleBreakItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  location_id?: string;
}

export class UpdateWeeklyScheduleDto {
  @ApiProperty({ type: [WeeklyScheduleWindowDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WeeklyScheduleWindowDto)
  windows!: WeeklyScheduleWindowDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  copy_to_weekdays?: number[];
}

export class ShiftItemDto {
  @ApiProperty({ example: 540 })
  @IsInt()
  @Min(0)
  @Max(1440)
  start_minute!: number;

  @ApiProperty({ example: 1020 })
  @IsInt()
  @Min(0)
  @Max(1440)
  end_minute!: number;

  @ApiPropertyOptional({ default: 'any' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  modality?: string;

  @ApiPropertyOptional({ type: [ScheduleBreakItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleBreakItemDto)
  breaks?: ScheduleBreakItemDto[];

  @ApiPropertyOptional({ description: 'Active clinic/office location for an in-person shift' })
  @IsOptional()
  @IsUUID()
  location_id?: string;
}

export class DailyScheduleOverrideDto {
  @ApiProperty({ example: '2026-12-10' })
  @IsDateString()
  override_date!: string;

  @ApiPropertyOptional({ type: [ShiftItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ShiftItemDto)
  shifts?: ShiftItemDto[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  is_closed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ScheduleConflictPreviewDto {
  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  from_date!: string;

  @ApiProperty({ example: '2026-12-14' })
  @IsDateString()
  to_date!: string;

  @ApiPropertyOptional({ type: [WeeklyScheduleWindowDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WeeklyScheduleWindowDto)
  proposed_windows?: WeeklyScheduleWindowDto[];

  @ApiPropertyOptional({ type: DailyScheduleOverrideDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DailyScheduleOverrideDto)
  proposed_daily_override?: DailyScheduleOverrideDto;

  @ApiPropertyOptional({ type: ScheduleExceptionItemDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ScheduleExceptionItemDto)
  proposed_exception?: ScheduleExceptionItemDto;
}

export class CreateDirectBookingDto {
  @ApiProperty()
  @IsUUID()
  patient_user_id!: string;

  @ApiProperty()
  @IsUUID()
  provider_user_id!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  slot_id?: string;

  @ApiProperty({ description: 'Exact active, approved service authorized for the provider' })
  @IsString()
  @MaxLength(80)
  service_type_key!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  overbooking?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  overbooking_reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotency_key?: string;
}

export class JoinWaitlistDto {
  @ApiProperty()
  @IsUUID()
  provider_user_id!: string;

  @ApiPropertyOptional({ default: 'text_consultation' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  service_type_key?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  location_id?: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  preferred_date_from!: string;

  @ApiProperty({ example: '2026-12-07' })
  @IsDateString()
  preferred_date_to!: string;

  @ApiPropertyOptional({ enum: ['morning', 'afternoon', 'evening', 'any'], default: 'any' })
  @IsOptional()
  @IsIn(['morning', 'afternoon', 'evening', 'any'])
  preferred_time_of_day?: 'morning' | 'afternoon' | 'evening' | 'any';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ClaimWaitlistSlotDto {
  @ApiProperty()
  @IsUUID()
  slot_id!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotency_key?: string;
}

export class DelegateStaffAccessDto {
  @ApiProperty()
  @IsUUID()
  staff_user_id!: string;

  @ApiPropertyOptional({ enum: ['secretary', 'assistant', 'clinic_manager'], default: 'secretary' })
  @IsOptional()
  @IsIn(['secretary', 'assistant', 'clinic_manager'])
  role?: 'secretary' | 'assistant' | 'clinic_manager';

  @ApiProperty({ type: [String], example: ['view_calendar', 'manage_appointments', 'manage_schedule', 'overbooking'] })
  @IsArray()
  permissions!: string[];
}

export class CreateProviderLocationDto {
  @ApiProperty({ example: 'مطب دکتر کریمی' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title!: string;

  @ApiProperty({ example: 'تهران، خیابان ولیعصر، جنب بیمارستان دی، پلاک ۱۲' })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  address!: string;

  @ApiPropertyOptional({ default: 'تهران' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ApiPropertyOptional({ default: 'Asia/Tehran' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  instructions?: string;

  @ApiPropertyOptional({ example: 35.7892 })
  @IsOptional()
  latitude?: number;

  @ApiPropertyOptional({ example: 51.3782 })
  @IsOptional()
  longitude?: number;

  @ApiPropertyOptional({ example: 'https://maps.google.com/?q=35.7892,51.3782' })
  @IsOptional()
  @IsString()
  map_url?: string;
}

export class AnalyticsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  provider_user_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from_date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to_date?: string;
}
