import { IsUUID, IsString, IsOptional, IsEnum, IsDate } from 'class-validator';
import { NotificationStatus } from '../enums/notification-status.enum';
import { NotificationChannel } from '../enums/notification-channel.enum';

export class NotificationResponseDto {
  @IsUUID()
  notification_id: string;

  @IsUUID()
  user_id: string;

  @IsOptional()
  @IsString()
  custom_subject?: string;

  @IsOptional()
  @IsString()
  custom_body?: string;

  @IsEnum(NotificationChannel)
  channel: NotificationChannel;

  @IsEnum(NotificationStatus)
  status: NotificationStatus;

  @IsDate()
  created_at: Date;

  @IsOptional()
  @IsDate()
  sent_at?: Date;

  @IsOptional()
  @IsDate()
  delivered_at?: Date;
}
