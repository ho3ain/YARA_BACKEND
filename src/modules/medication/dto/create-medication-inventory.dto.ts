import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsUUID, IsInt, IsOptional, Min } from 'class-validator';

export class CreateMedicationInventoryDto {
  @ApiProperty({
    description: 'The PatientMedication for which to create inventory',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patient_medication_id: string;

  @ApiProperty({
    description:
      'Initial count of medication units (e.g. pills, ml). Zero is valid: tracking may start while the patient is out of stock.',
    example: 30,
    minimum: 0,
  })
  @IsInt()
  @Min(0)
  initial_count: number;

  @ApiProperty({
    description:
      'Current remaining count. Optional; defaults to initial_count.',
    example: 30,
    required: false,
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  remaining_count?: number;

  @ApiProperty({
    description:
      'Threshold below which a refill reminder is triggered. Optional. It is a warning level in whole units and may be greater than the currently registered stock.',
    example: 5,
    required: false,
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  refill_threshold?: number;

  @ApiProperty({
    description:
      'Whether reaching refill_threshold may create a low-stock reminder. Defaults to true for backwards compatibility.',
    required: false,
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  refill_reminder_enabled?: boolean;
}
