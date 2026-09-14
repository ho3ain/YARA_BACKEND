import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * OPS-082 — body of POST /support/tickets/doctor-threads.
 *
 * Everything authorization-relevant is SERVER-derived: the doctor is the
 * authenticated actor; `patient_id` selects WHICH connected patient the
 * thread belongs to (never WHO grants access); category/priority/assignee
 * do not exist on a doctor_patient thread (it is not a support ticket).
 */
export class DoctorThreadCreateDto {
  @ApiProperty({
    format: 'uuid',
    description: "The doctor's OWN connected patient",
  })
  @IsUUID()
  patient_id!: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  subject?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  initial_message?: string;
}
