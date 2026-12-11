import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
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

export class CreateCareTaskDto {
  @ApiPropertyOptional({
    description: 'Idempotency key for safe retry of task creation',
    example: 'care-task-create-abc123',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  idempotencyKey?: string;
  @ApiProperty({
    description: 'Patient (Subject) this task is about',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  patient_id: string;

  @ApiPropertyOptional({
    description: 'Task type',
    enum: CareTaskType,
    example: CareTaskType.MEASUREMENT,
    default: CareTaskType.GENERAL,
  })
  @IsOptional()
  @IsEnum(CareTaskType)
  task_type?: CareTaskType;

  @ApiProperty({
    description: 'Short task title',
    example: 'Measure blood pressure',
  })
  @IsNotEmpty()
  @IsString()
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional({
    description: 'Optional task description',
    example: 'Check systolic and diastolic, record both values',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Priority level',
    enum: CareTaskPriority,
    example: CareTaskPriority.HIGH,
    default: CareTaskPriority.NORMAL,
  })
  @IsOptional()
  @IsEnum(CareTaskPriority)
  priority?: CareTaskPriority;

  @ApiPropertyOptional({
    description: 'Due date/time (ISO-8601)',
    example: '2026-11-03T08:00:00Z',
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  due_at?: string;

  @ApiPropertyOptional({
    description: 'Whether the patient must confirm completion',
    example: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  patient_confirmation_required?: boolean;

  @ApiPropertyOptional({
    description: 'User ID of the person assigned to perform this task',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  assigned_to_user_id?: string;

  @ApiPropertyOptional({
    description: 'Optional linked reminder occurrence id',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  related_occurrence_id?: string;
}
