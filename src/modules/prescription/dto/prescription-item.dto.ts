import {
  IsUUID,
  IsString,
  IsInt,
  Min,
  IsOptional,
  IsArray,
  ArrayMaxSize,
  IsNotEmpty,
} from 'class-validator';

export class PrescriptionItemDto {
  @IsUUID()
  medication_id: string;

  @IsString()
  @IsNotEmpty()
  dosage: string;

  @IsInt()
  @Min(1)
  frequency_per_day: number;

  @IsInt()
  @Min(1)
  duration_days: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  suggested_times?: string[];

  @IsOptional()
  @IsString()
  instructions?: string;
}
