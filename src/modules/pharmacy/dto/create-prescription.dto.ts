import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreatePrescriptionDto {
  @IsUUID()
  pharmacy_id: string;

  @IsUUID()
  patient_id: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  doctor_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  doctor_license?: string;

  @IsDateString()
  prescription_date: string; // YYYY-MM-DD

  @IsOptional()
  @IsString()
  notes?: string;

  // SQL: status default 'pending'
  @IsOptional()
  @IsString()
  status?: 'pending' | 'filled' | 'partially_filled' | 'cancelled';
}
