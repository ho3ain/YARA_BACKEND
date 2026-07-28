import { IsBoolean, IsOptional, IsString, IsUUID } from 'class-validator';

export class UpdatePatientMedicationDto {
  @IsOptional()
  @IsString()
  custom_name?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsUUID()
  medication_id?: string;
}
