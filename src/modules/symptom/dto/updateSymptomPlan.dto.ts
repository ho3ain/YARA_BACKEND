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
  @IsOptional()
  @IsEnum(SymptomFrequencyType)
  frequency_type?: SymptomFrequencyType;

  @IsOptional()
  @IsObject()
  frequency_config?: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  default_baseline?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
