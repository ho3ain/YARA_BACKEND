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
  @IsUUID()
  symptom_id: string;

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
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  /** @deprecated legacy ambiguous field; accepted only when equal to patient_id. */
  @IsOptional()
  @IsUUID()
  profile_id?: string;

  @IsEnum(SymptomFrequencyType)
  frequency_type: SymptomFrequencyType;

  @IsOptional()
  @IsObject()
  frequency_config?: Record<string, unknown>;

  /** Default baseline (0..10) applied to PlanItems that do not override. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  default_baseline?: number;

  @IsISO8601()
  start_date: string;

  @IsOptional()
  @IsString()
  end_date?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SymptomPlanItemInput)
  symptoms: SymptomPlanItemInput[];
}
