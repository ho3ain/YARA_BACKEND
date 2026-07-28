import {
  IsUUID,
  IsOptional,
  IsEnum,
  IsDateString,
  IsNumber,
  Min,
  IsString,
  MaxLength,
} from 'class-validator';

import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

export class RecordIntakeDto {
  @IsUUID()
  patient_medication_id: string;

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
