import { Transform } from 'class-transformer';
import type { TransformFnParams } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MedicationIntakeStatus,
  normalizeMedicationIntakeStatus,
} from '../utils/medicationIntakeStatus.enum';

function transformIntakeStatus({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return normalizeMedicationIntakeStatus(input) ?? input;
}

export class RecordIntakeDto {
  @IsUUID()
  patient_medication_id: string;

  @IsOptional()
  @IsUUID()
  medication_plan_id?: string;

  @IsOptional()
  @IsDateString()
  scheduled_time?: string;

  @IsOptional()
  @IsDateString()
  taken_at?: string;

  @IsOptional()
  @IsDateString()
  expected_at?: string;

  @IsOptional()
  @Transform(transformIntakeStatus)
  @IsEnum(MedicationIntakeStatus)
  status?: MedicationIntakeStatus;

  @IsOptional()
  @IsNumber()
  @Min(0)
  dose_taken?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
