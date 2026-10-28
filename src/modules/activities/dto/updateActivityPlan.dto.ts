import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsObject,
  IsOptional,
} from 'class-validator';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';

export class UpdateActivityPlanDto {
  @ApiProperty({
    description: 'New frequency type',
    enum: ActivityFrequencyType,
    required: false,
  })
  @IsOptional()
  @IsEnum(ActivityFrequencyType)
  frequency_type?: ActivityFrequencyType;

  @ApiProperty({
    description: 'New frequency configuration',
    required: false,
    type: Object,
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  frequency_config?: Record<string, unknown>;

  @ApiProperty({
    description: 'Whether the plan is active',
    example: false,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiProperty({
    description:
      'New plan start date (YYYY-MM-DD) in the patient timezone. Future reminder generation never precedes this local day.',
    example: '2026-01-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  start_date?: string;
}
