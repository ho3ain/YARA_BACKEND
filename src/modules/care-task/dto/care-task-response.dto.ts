import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CareTaskConfirmationStatus,
  CareTaskPriority,
  CareTaskStatus,
  CareTaskType,
} from '../entities/care-task.entity';

export class CareTaskResponseDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  id: string;

  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  patient_id: string;

  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  created_by_user_id: string;

  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  assigned_to_user_id: string;

  @ApiProperty({ enum: CareTaskType, example: CareTaskType.MEASUREMENT })
  task_type: CareTaskType;

  @ApiProperty({ enum: CareTaskStatus, example: CareTaskStatus.PENDING })
  status: CareTaskStatus;

  @ApiProperty({ enum: CareTaskPriority, example: CareTaskPriority.NORMAL })
  priority: CareTaskPriority;

  @ApiProperty({ example: 'Measure blood pressure' })
  title: string;

  @ApiPropertyOptional({ example: 'Check systolic and diastolic' })
  description: string | null;

  @ApiPropertyOptional({ example: '2026-11-03T08:00:00Z', format: 'date-time' })
  due_at: Date | null;

  @ApiPropertyOptional({ example: '2026-11-03T09:00:00Z', format: 'date-time' })
  completed_at: Date | null;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  completed_by_user_id: string | null;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  related_treatment_id: string | null;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  related_occurrence_id: string | null;

  @ApiProperty({ example: false })
  patient_confirmation_required: boolean;

  @ApiProperty({
    enum: CareTaskConfirmationStatus,
    example: CareTaskConfirmationStatus.NONE,
  })
  patient_confirmation_status: CareTaskConfirmationStatus;

  @ApiProperty({ example: '2026-11-02T10:00:00Z', format: 'date-time' })
  created_at: Date;

  @ApiProperty({ example: '2026-11-02T10:00:00Z', format: 'date-time' })
  updated_at: Date;
}
