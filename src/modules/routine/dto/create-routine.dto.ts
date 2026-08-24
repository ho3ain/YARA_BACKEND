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
  @IsUUID()
  patient_id: string;

  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsDateString()
  start_date?: string;

  @IsOptional()
  @IsDateString()
  end_date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  is_template?: boolean;
}
