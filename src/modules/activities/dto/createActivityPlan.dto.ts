import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';

export class CreateActivityPlanDto {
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

  /** @deprecated */
  @ApiProperty({
    description: 'Legacy profile_id (deprecated)',
    required: false,
    format: 'uuid',
    deprecated: true,
  })
  @IsOptional()
  @IsUUID()
  profile_id?: string;

  @ApiProperty({
    description: 'Optional activity template ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  template_id?: string;

  @ApiProperty({
    description: 'Custom name (overrides template name)',
    example: 'My morning walk',
    required: false,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  custom_name?: string;

  @ApiProperty({
    description: 'Frequency type for the activity plan',
    enum: ActivityFrequencyType,
    example: ActivityFrequencyType.DAILY,
  })
  @IsEnum(ActivityFrequencyType)
  frequency_type: ActivityFrequencyType;

  @ApiProperty({
    description:
      'Frequency configuration (structure depends on frequency_type)',
    required: false,
    type: Object,
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  frequency_config?: Record<string, unknown>;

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
