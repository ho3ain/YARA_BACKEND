import { IsUUID, IsInt, IsOptional, Min } from 'class-validator';

export class CreateMedicationInventoryDto {
  @IsUUID()
  patient_medication_id: string;

  @IsInt()
  @Min(1)
  initial_count: number;

  @IsOptional()
  @IsInt()
  remaining_count?: number;

  @IsOptional()
  @IsInt()
  refill_threshold?: number;
}
