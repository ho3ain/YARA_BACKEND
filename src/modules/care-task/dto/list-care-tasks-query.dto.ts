import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsDateString, IsEnum, IsOptional, IsUUID, Min } from 'class-validator';
import { CareTaskStatus, CareTaskType } from '../entities/care-task.entity';

export class ListCareTasksQueryDto {
  @ApiPropertyOptional({ description: 'Filter by patient id', format: 'uuid' })
  @IsOptional()
  @Transform(({ value }) =>
    !value || value === 'undefined' || value === ':value' || value === 'null'
      ? undefined
      : value,
  )
  @IsUUID()
  patient_id?: string;

  @ApiPropertyOptional({
    description: 'Filter by task status',
    enum: CareTaskStatus,
  })
  @IsOptional()
  @IsEnum(CareTaskStatus)
  status?: CareTaskStatus;

  @ApiPropertyOptional({
    description: 'Filter by task type',
    enum: CareTaskType,
  })
  @IsOptional()
  @IsEnum(CareTaskType)
  task_type?: CareTaskType;

  @ApiPropertyOptional({
    description: 'Filter by assigned-to user id',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  assigned_to_user_id?: string;

  @ApiPropertyOptional({
    description: 'Only tasks due before this time',
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  due_before?: string;

  @ApiPropertyOptional({
    description: 'Only tasks due after this time',
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  due_after?: string;

  @ApiPropertyOptional({ description: 'Page number', default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: 'Page size',
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  limit?: number;
}
