import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { ReminderEntityType } from '../enums/reminder-entity-type.enum';

export class CreateReminderDto {
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  @IsOptional()
  @IsUUID()
  created_by_user_id?: string;

  /** @deprecated Legacy internal owner field. */
  @IsOptional()
  @IsUUID()
  user_id?: string;

  @IsEnum(ReminderEntityType)
  entity_type: string;

  @IsUUID()
  entity_id: string;

  @IsObject()
  schedule_config: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  timezone?: string;
}
