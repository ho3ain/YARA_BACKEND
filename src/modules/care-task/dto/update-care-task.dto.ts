import {
  ApiPropertyOptional,
} from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  CareTaskConfirmationStatus,
  CareTaskPriority,
  CareTaskStatus,
  CareTaskType,
} from '../entities/care-task.entity';

export class UpdateCareTaskDto {
  @ApiPropertyOptional({
    enum: CareTaskType,
    example: CareTaskType.MEASUREMENT,
  })
  @IsOptional()
  @IsEnum(CareTaskType)
  task_type?: CareTaskType;

  @ApiPropertyOptional({
    description: 'Short task title',
    example: 'Measure blood pressure',
    maxLength: 200,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({
    description: 'Optional task description',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    enum: CareTaskStatus,
    example: CareTaskStatus.IN_PROGRESS,
  })
  @IsOptional()
  @IsEnum(CareTaskStatus)
  status?: CareTaskStatus;

  @ApiPropertyOptional({
    enum: CareTaskPriority,
    example: CareTaskPriority.URGENT,
  })
  @IsOptional()
  @IsEnum(CareTaskPriority)
  priority?: CareTaskPriority;

  @ApiPropertyOptional({
    description: 'Due date/time (ISO-8601)',
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  due_at?: string;

  @ApiPropertyOptional({
    description: 'Whether the patient must confirm completion',
  })
  @IsOptional()
  @IsBoolean()
  patient_confirmation_required?: boolean;

  @ApiPropertyOptional({
    description: 'Optional linked reminder occurrence id',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  related_occurrence_id?: string;
}
