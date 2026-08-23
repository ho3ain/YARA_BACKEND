import { Transform } from 'class-transformer';
import type { TransformFnParams } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import {
  MedicationIntervalUnit,
  MedicationPlanType,
  normalizeMedicationIntervalUnit,
  normalizeMedicationPlanType,
} from '../contracts/medication-plan-schedule.contract';

function transformPlanType({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return normalizeMedicationPlanType(input) ?? input;
}

function transformIntervalUnit({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return normalizeMedicationIntervalUnit(input) ?? input;
}

export class CreateMedicationPlanDto {
  @IsUUID()
  patient_medication_id: string;

  @IsOptional()
  @IsDateString()
  start_date?: string;

  @IsOptional()
  @IsDateString()
  end_date?: string;

  @Transform(transformPlanType)
  @IsEnum(MedicationPlanType)
  plan_type: MedicationPlanType;

  @IsOptional()
  @IsInt()
  @Min(1)
  frequency_count?: number;

  @IsOptional()
  @Transform(transformIntervalUnit)
  @IsEnum(MedicationIntervalUnit)
  frequency_unit?: MedicationIntervalUnit;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  specific_days?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  time_of_day?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  cycle_on_days?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  cycle_off_days?: number;

  @IsOptional()
  @IsString()
  condition?: string;

  @IsOptional()
  @IsString()
  quantity_per_dose?: string;
}
