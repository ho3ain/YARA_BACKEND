import { IsBoolean, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreatePatientMedicationDto {
  @IsUUID()
  medication_id: string;

  @IsOptional()
  @IsString()
  custom_name?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean = true;
}
