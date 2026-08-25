import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { SymptomFrequencyType } from '../../../entities/symptom/symptomPlan.entity';

export class UpdateSymptomPlanDto {
  @ApiProperty({
    description: 'New frequency type',
    enum: SymptomFrequencyType,
    required: false,
  })
  @IsOptional()
  @IsEnum(SymptomFrequencyType)
  frequency_type?: SymptomFrequencyType;

  @ApiProperty({
    description: 'New frequency configuration',
    required: false,
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  frequency_config?: Record<string, unknown>;

  @ApiProperty({
    description: 'New default baseline (0-10)',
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
    description: 'Whether the plan is active',
    example: false,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
