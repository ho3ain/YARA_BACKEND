import { IsUUID, IsString, IsOptional, IsArray, IsEnum } from 'class-validator';

import { NotificationChannel } from '../enums/notification-channel.enum';

export class CreateNotificationDto {
  @IsUUID()
  user_id: string;

  @IsUUID()
  @IsOptional()
  template_id?: string;

  @IsString()
  @IsOptional()
  custom_subject?: string;

  @IsString()
  @IsOptional()
  custom_body?: string;

  @IsArray()
  @IsEnum(NotificationChannel, { each: true })
  @IsOptional()
  channels?: NotificationChannel[];

  @IsUUID()
  @IsOptional()
  medication_plan_id?: string;

  @IsUUID()
  @IsOptional()
  patient_medication_id?: string;
}
