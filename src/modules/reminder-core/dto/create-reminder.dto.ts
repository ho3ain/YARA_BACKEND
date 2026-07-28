import { IsUUID, IsString, IsObject, IsOptional } from 'class-validator';

export class CreateReminderDto {
  @IsUUID()
  user_id: string;

  @IsString()
  entity_type: string;

  @IsUUID()
  entity_id: string;

  @IsObject()
  schedule_config: Record<string, any>;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;

  @IsOptional()
  @IsString()
  timezone?: string;
}
