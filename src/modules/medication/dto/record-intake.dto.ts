import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import type { TransformFnParams } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MedicationIntakeStatus,
  normalizeMedicationIntakeStatus,
} from '../utils/medicationIntakeStatus.enum';

function transformIntakeStatus({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return normalizeMedicationIntakeStatus(input) ?? input;
}

export class RecordIntakeDto {
  @ApiProperty({
    description: 'The PatientMedication for which intake is being recorded',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patient_medication_id: string;

  @ApiProperty({
    description: 'Optional MedicationPlan reference (for adherence tracking)',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  medication_plan_id?: string;

  @ApiProperty({
    description: 'Scheduled time of the dose (ISO-8601 datetime)',
    example: '2026-01-15T08:00:00Z',
    required: false,
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  scheduled_time?: string;

  @ApiProperty({
    description: 'Actual time the dose was taken (ISO-8601 datetime)',
    example: '2026-01-15T08:15:00Z',
    required: false,
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  taken_at?: string;

  @ApiProperty({
    description:
      'Expected time (ISO-8601 datetime). Used for adherence scoring.',
    example: '2026-01-15T08:00:00Z',
    required: false,
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  expected_at?: string;

  @ApiProperty({
    description: 'Intake status',
    enum: MedicationIntakeStatus,
    example: MedicationIntakeStatus.TAKEN,
    required: false,
  })
  @IsOptional()
  @Transform(transformIntakeStatus)
  @IsEnum(MedicationIntakeStatus)
  status?: MedicationIntakeStatus;

  @ApiProperty({
    description: 'Dose amount taken (e.g. 1, 0.5, 2)',
    example: 1,
    required: false,
    minimum: 0,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  dose_taken?: number;

  @ApiProperty({
    description: 'Optional note about the intake',
    example: 'Took with breakfast',
    required: false,
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiProperty({
    description:
      'Anatomical injection site identifier (e.g. abdomen_right_lower, thigh_left_anterior)',
    example: 'abdomen_right_lower',
    required: false,
    maxLength: 80,
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  injection_site?: string;

  @ApiProperty({
    description: 'Optional occurrence/dose client or server ID reference',
    example: 'occ-12345',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  occurrence_id?: string;
}
