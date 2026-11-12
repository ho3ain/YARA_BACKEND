import { ApiProperty } from '@nestjs/swagger';
import {
  IsUUID,
  IsOptional,
  IsString,
  IsDateString,
  IsArray,
  ArrayMinSize,
  ValidateNested,
  MaxLength,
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
  @ApiProperty({
    description: 'Canonical Patient Subject (UUID)',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patient_id: string;

  @ApiProperty({
    description: 'Prescription date (ISO-8601 date string)',
    example: '2026-01-15',
    format: 'date',
  })
  @IsDateString()
  prescription_date: string;

  @ApiProperty({
    description: 'Doctor name',
    example: 'Dr. Smith',
    required: false,
    maxLength: 200,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  doctor_name?: string;

  @ApiProperty({
    description: 'Doctor license number',
    example: 'MD-12345',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  doctor_license?: string;

  @ApiProperty({
    description: 'Additional notes for the pharmacist',
    example: 'Take with food',
    required: false,
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiProperty({
    description:
      'Optional idempotency key (alternative to header). If provided, takes precedence over the Idempotency-Key header.',
    example: 'idem-abc-123',
    required: false,
    maxLength: 200,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotency_key?: string;

  @ApiProperty({
    description:
      'Prescription items (medication + dosage). At least one required.',
    type: [PrescriptionItemDto],
    minItems: 1,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PrescriptionItemDto)
  items: PrescriptionItemDto[];
}
