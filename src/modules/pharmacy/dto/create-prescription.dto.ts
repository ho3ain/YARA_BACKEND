import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  IsIn,
} from 'class-validator';

export class CreatePrescriptionDto {
  @ApiProperty({
    description: 'Pharmacy ID that fills the prescription',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  pharmacy_id: string;

  @ApiProperty({
    description: 'Patient ID (canonical)',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patient_id: string;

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
    description: 'Prescription date (ISO-8601 YYYY-MM-DD)',
    example: '2026-01-15',
    format: 'date',
  })
  @IsDateString()
  prescription_date: string;

  @ApiProperty({
    description: 'Optional notes for the pharmacist',
    example: 'Take with food',
    required: false,
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  // SQL: status default 'pending'
  @ApiProperty({
    description: 'Initial prescription status',
    enum: ['pending', 'filled', 'partially_filled', 'cancelled'],
    example: 'pending',
    required: false,
    default: 'pending',
  })
  @IsOptional()
  @IsString()
  @IsIn(['pending', 'filled', 'partially_filled', 'cancelled'])
  status?: 'pending' | 'filled' | 'partially_filled' | 'cancelled';
}
