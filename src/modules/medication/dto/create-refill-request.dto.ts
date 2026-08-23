import { IsUUID, IsOptional, IsString } from 'class-validator';

export class CreateRefillRequestDto {
  @IsUUID()
  patient_medication_id: string;

  @IsOptional()
  @IsUUID()
  pharmacy_id?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
