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

export class CreateBookingHoldDto {
  @ApiProperty()
  @IsUUID()
  provider_user_id!: string;

  @ApiProperty()
  @IsUUID()
  slot_id!: string;

  @ApiPropertyOptional({ default: 'text_consultation' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  service_type_key?: string;

  @ApiPropertyOptional({
    description: 'Idempotency key (also accepted via Idempotency-Key header)',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotency_key?: string;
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

  @ApiPropertyOptional({ default: 'text_consultation' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  service_type_key?: string;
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

  @ApiPropertyOptional({ default: 'text_consultation' })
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
