import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SymptomFrequencyType } from '../../../entities/symptom/symptomPlan.entity';

export class SymptomPlanItemInput {
  @ApiProperty({
    description: 'Symptom definition ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  symptom_id: string;

  @ApiProperty({
    description: 'Optional baseline severity (0-10)',
    example: 3,
    required: false,
    minimum: 0,
    maximum: 10,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  baseline?: number;
}

export class CreateSymptomPlanDto {
  /**
   * Canonical Patient Subject. If omitted, the PatientAccessService
   * resolves the actor's self Patient.
   */
  @ApiProperty({
    description:
      'Canonical Patient Subject. If omitted, resolved from actor (self-patient only).',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  /** @deprecated legacy ambiguous field; accepted only when equal to patient_id. */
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
    description: 'Frequency type for the plan',
    enum: SymptomFrequencyType,
    example: SymptomFrequencyType.DAILY,
  })
  @IsEnum(SymptomFrequencyType)
  frequency_type: SymptomFrequencyType;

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

  /** Default baseline (0..10) applied to PlanItems that do not override. */
  @ApiProperty({
    description: 'Default baseline (0-10) for PlanItems that do not override',
    example: 3,
    required: false,
    minimum: 0,
    maximum: 10,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  default_baseline?: number;

  @ApiProperty({
    description: 'Plan start date (ISO-8601 date)',
    example: '2026-01-15',
    format: 'date',
  })
  @IsISO8601()
  start_date: string;

  @ApiProperty({
    description: 'Plan end date (ISO-8601 date). Optional.',
    example: '2026-04-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsString()
  end_date?: string;

  @ApiProperty({
    description:
      'Symptoms to preselect; an empty array creates a general mood/symptom check-in.',
    type: [SymptomPlanItemInput],
    minItems: 0,
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SymptomPlanItemInput)
  symptoms: SymptomPlanItemInput[];
}
