import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ArrayMaxSize,
} from 'class-validator';

export class CreateMedicationDto {
  @ApiProperty({
    description: 'Medication display name',
    example: 'Metformin',
    maxLength: 255,
  })
  @IsString()
  @MaxLength(255)
  name: string;

  @ApiProperty({
    description: 'Generic (scientific) name',
    example: 'Metformin Hydrochloride',
    required: false,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  generic_name?: string;

  @ApiProperty({
    description: 'Medication description (uses, side effects, etc.)',
    example: 'Oral antihyperglycemic agent used to treat type 2 diabetes.',
    required: false,
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({
    description: 'Brand name (if applicable)',
    example: 'Glucophage',
    required: false,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  brand_name?: string;

  @ApiProperty({
    description: 'Manufacturer name',
    example: 'Merck',
    required: false,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  manufacturer?: string;

  @ApiProperty({
    description: 'Dosage form (e.g. tablet, capsule, syrup)',
    example: 'tablet',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  dosage_form?: string;

  @ApiProperty({
    description: 'Strength (e.g. 500mg, 10mg/ml)',
    example: '500mg',
    required: false,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  strength?: string;

  @ApiProperty({
    description: 'Image URL for the medication',
    example: 'https://cdn.example.com/medications/metformin.png',
    required: false,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  image_url?: string;

  @ApiProperty({
    description: 'List of warning messages for this medication',
    example: ['May cause drowsiness', 'Avoid alcohol'],
    required: false,
    type: [String],
    maxItems: 20,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  warnings?: string[];

  @ApiProperty({
    description: 'Category name (legacy)',
    example: 'Antidiabetic',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiProperty({
    description: 'Category ID (canonical)',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  category_id?: string;
}
