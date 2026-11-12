import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  Max,
} from 'class-validator';
import { MeasurementFrequencyType } from '../enums/measurement-frequency-type.enum';

export class CreateMeasurementPlanDto {
  @ApiProperty({
    description:
      'Patient ID (canonical). If omitted, resolved from actor (self).',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  /** @deprecated Legacy MeasurementRecipient ID. */
  @ApiProperty({
    description: 'Legacy MeasurementRecipient ID (deprecated)',
    required: false,
    format: 'uuid',
    deprecated: true,
  })
  @IsOptional()
  @IsUUID()
  recipient_id?: string;

  @ApiProperty({
    description: 'Measurement definition to track',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  measurement_definition_id: string;

  @ApiProperty({
    description: 'Frequency type for the plan',
    enum: MeasurementFrequencyType,
    example: MeasurementFrequencyType.DAILY,
  })
  @IsEnum(MeasurementFrequencyType)
  frequency_type: MeasurementFrequencyType;

  @ApiProperty({
    description: 'For INTERVAL frequency: how often (days)',
    example: 2,
    required: false,
    minimum: 1,
    maximum: 365,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  every_x_days?: number;

  @ApiProperty({
    description: 'For WEEKLY frequency: days of the week (0=Sun, 6=Sat)',
    example: [1, 3, 5],
    required: false,
    type: [Number],
  })
  @IsOptional()
  @IsArray()
  week_days?: number[];

  @ApiProperty({
    description: 'Times of day in HH:mm format (24-hour)',
    example: ['08:00', '20:00'],
    required: false,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  times_of_day?: string[];

  @ApiProperty({
    description: 'Selected unit code (e.g. "mmHg", "kg")',
    example: 'mmHg',
  })
  @IsString()
  selected_unit_code: string;

  @ApiProperty({
    description:
      'Target configuration (e.g. {min: 60, max: 80} for systolic BP)',
    required: false,
    type: Object,
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  target_config?: Record<string, unknown>;

  @ApiProperty({
    description: 'Whether to create a Reminder for this plan',
    example: true,
    required: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  reminder_enabled?: boolean;

  @ApiProperty({
    description:
      'Plan start date (YYYY-MM-DD) in the patient timezone. No reminder occurrence is generated before this local day. If omitted, the plan starts when it is created.',
    example: '2026-01-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  start_date?: string;
}
