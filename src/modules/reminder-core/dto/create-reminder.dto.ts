import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ReminderEntityType } from '../enums/reminder-entity-type.enum';

export class CreateReminderDto {
  @ApiProperty({
    description:
      'Canonical Patient Subject (UUID). Optional; resolved from created_by_user_id if self.',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  @ApiProperty({
    description: 'Actor who created the reminder (UUID)',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  created_by_user_id?: string;

  /** @deprecated Legacy internal owner field. */
  @ApiProperty({
    description: 'Legacy owner field (deprecated)',
    required: false,
    format: 'uuid',
    deprecated: true,
  })
  @IsOptional()
  @IsUUID()
  user_id?: string;

  @ApiProperty({
    description: 'Type of entity this reminder is attached to',
    enum: ReminderEntityType,
    example: ReminderEntityType.ROUTINE_ITEM,
  })
  @IsEnum(ReminderEntityType)
  entity_type: string;

  @ApiProperty({
    description: 'ID of the related entity',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  entity_id: string;

  @ApiProperty({
    description:
      'Schedule configuration (canonical schedule contract from REM-004)',
    example: { type: 'daily', hour: 8, minute: 0 },
    type: Object,
    additionalProperties: true,
  })
  @IsObject()
  schedule_config: Record<string, unknown>;

  @ApiProperty({
    description: 'Optional metadata',
    required: false,
    type: Object,
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiProperty({
    description: 'IANA timezone identifier',
    example: 'Asia/Tehran',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  timezone?: string;
}
