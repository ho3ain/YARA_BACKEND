import { ApiProperty } from '@nestjs/swagger';
import {
  IsUUID,
  IsString,
  IsInt,
  Min,
  IsOptional,
  IsArray,
  ArrayMaxSize,
  IsNotEmpty,
  MaxLength,
} from 'class-validator';

/**
 * PrescriptionItemDto (PRE-003, PRE-008).
 *
 * Required: medication_id, quantity, dosage.
 * quantity must be a positive integer.
 */
export class PrescriptionItemDto {
  @ApiProperty({
    description: 'Medication (catalog) ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  medication_id: string;

  @ApiProperty({
    description: 'Quantity to dispense (must be positive integer)',
    example: 30,
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiProperty({
    description: 'Dosage instruction (e.g. "1 tablet twice daily")',
    example: '1 tablet twice daily',
    maxLength: 100,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  dosage: string;

  @ApiProperty({
    description: 'How many times per day to take',
    example: 2,
    required: false,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  frequency_per_day?: number;

  @ApiProperty({
    description: 'Duration in days',
    example: 30,
    required: false,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  duration_days?: number;

  @ApiProperty({
    description: 'Suggested times of day (HH:mm, 24-hour)',
    example: ['08:00', '20:00'],
    required: false,
    type: [String],
    maxItems: 10,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  suggested_times?: string[];

  @ApiProperty({
    description: 'Additional instructions for the patient',
    example: 'Take with breakfast and dinner',
    required: false,
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;

  @ApiProperty({
    description: 'Duration text (e.g. "30 days", "1 month")',
    example: '30 days',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  duration?: string;
}
