import {
  IsUUID,
  IsString,
  IsInt,
  Min,
  IsOptional,
  IsArray,
  ArrayMaxSize,
  IsNotEmpty,
  MaxLength,
} from 'class-validator';

/**
 * PrescriptionItemDto (PRE-003, PRE-008).
 *
 * Required: medication_id, quantity, dosage.
 * quantity must be a positive integer.
 */
export class PrescriptionItemDto {
  @IsUUID()
  medication_id: string;

  @IsInt()
  @Min(1)
  quantity: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  dosage: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  frequency_per_day?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  duration_days?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  suggested_times?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  duration?: string;
}
