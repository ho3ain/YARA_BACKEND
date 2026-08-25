import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MaxLength,
} from 'class-validator';

export class CreatePrescriptionItemDto {
  @ApiProperty({
    description: 'Medication (catalog) ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  medication_id: string;

  @ApiProperty({
    description: 'Custom name (overrides medication.name)',
    example: 'My morning pill',
    required: false,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  custom_name?: string;

  @ApiProperty({
    description: 'Quantity to dispense (positive integer)',
    example: 30,
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiProperty({
    description: 'Dosage instruction (e.g. "1 tablet twice daily")',
    example: '1 tablet twice daily',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  dosage?: string;

  @ApiProperty({
    description: 'Duration (e.g. "30 days", "1 month")',
    example: '30 days',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  duration?: string;

  @ApiProperty({
    description: 'Additional instructions for the patient',
    example: 'Take with breakfast',
    required: false,
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;
}
