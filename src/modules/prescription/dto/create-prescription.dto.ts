import {
  IsUUID,
  IsOptional,
  IsString,
  IsDateString,
  IsArray,
  ArrayMinSize,
  ValidateNested,
  MaxLength,
  IsNumber,
  Min,
  IsInt,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PrescriptionItemDto } from './prescription-item.dto';

/**
 * CreatePrescriptionDto (PRE-002, PRE-003, PRE-005).
 *
 * Required fields (per PARSA/Playbook):
 *   - patient_id
 *   - prescription_date (ISO date)
 *   - items: each with medication_id, quantity, dosage
 *
 * Optional:
 *   - doctor_name, doctor_license, notes
 *   - idempotency_key (PRE-005)
 */
export class CreatePrescriptionDto {
  @IsUUID()
  patient_id: string;

  @IsDateString()
  prescription_date: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  doctor_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  doctor_license?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotency_key?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PrescriptionItemDto)
  items: PrescriptionItemDto[];
}
