import { ApiProperty } from '@nestjs/swagger';
import {
  IsUUID,
  IsString,
  IsOptional,
  IsDateString,
  IsBoolean,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * CreateRoutineDto (ROU-001).
 *
 * ROU-001: Routine ownership is canonical. `patient_id` is the
 * Patient Subject; the Actor is the authenticated user. The
 * controller MUST resolve the actor via @AuthUser and pass it
 * to the service.
 */
export class CreateRoutineDto {
  @ApiProperty({
    description:
      'Canonical Patient Subject (UUID). The actor must have EDIT_ROUTINES permission for this patient.',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patient_id: string;

  @ApiProperty({
    description: 'Routine title (human-readable)',
    example: 'Morning Medication Routine',
    minLength: 1,
    maxLength: 150,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title: string;

  @ApiProperty({
    description: 'Optional routine description',
    example: 'Take blood pressure medication and breakfast',
    required: false,
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({
    description:
      'Routine start date (ISO-8601 date string). Optional; defaults to creation date.',
    example: '2026-01-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  start_date?: string;

  @ApiProperty({
    description: 'Routine end date (ISO-8601 date string). Optional.',
    example: '2026-04-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  end_date?: string;

  @ApiProperty({
    description:
      'IANA timezone identifier. Optional; defaults to patient.timezone or UTC.',
    example: 'Asia/Tehran',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  timezone?: string;

  @ApiProperty({
    description: 'Whether this routine is a reusable template',
    example: false,
    required: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  is_template?: boolean;
}
