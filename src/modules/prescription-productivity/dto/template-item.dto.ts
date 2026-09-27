import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * PrescriptionTemplateItemDto — one reusable line of a template.
 *
 * Deliberately the SAME required/optional split as the real prescription item
 * contract (medication_id + quantity + dosage required, duration/instructions
 * optional), so applying a template yields a draft that already satisfies
 * POST /pharmacist/prescriptions instead of a half-filled form the pharmacist
 * must repair. The DTO-only item fields with no database column
 * (frequency_per_day, duration_days, suggested_times) are NOT accepted here:
 * a template must never promise a field the prescription cannot persist.
 */
export class PrescriptionTemplateItemDto {
  @ApiProperty({
    description: 'Medication (catalog) ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  medication_id: string;

  @ApiProperty({
    description:
      'Quantity (positive integer) — same rule as a prescription item',
    example: 20,
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiProperty({
    description: 'Dosage text (e.g. "500 mg")',
    example: '500 mg',
    maxLength: 100,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  dosage: string;

  @ApiProperty({
    description: 'Duration text (e.g. "7 days")',
    example: '7 days',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  duration?: string;

  @ApiProperty({
    description: 'Instructions for the patient',
    example: 'Twice daily',
    required: false,
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;
}
