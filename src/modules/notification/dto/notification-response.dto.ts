import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, IsString, IsOptional, IsEnum, IsDate } from 'class-validator';
import { NotificationStatus } from '../enums/notification-status.enum';
import { NotificationChannel } from '../enums/notification-channel.enum';

export class NotificationResponseDto {
  @ApiProperty({
    description: 'Notification ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  notification_id: string;

  @ApiProperty({
    description: 'Recipient user ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  user_id: string;

  @ApiProperty({
    description: 'Custom subject (if no template used)',
    example: 'Time to take your medication',
    required: false,
  })
  @IsOptional()
  @IsString()
  custom_subject?: string;

  @ApiProperty({
    description: 'Custom body (if no template used)',
    example: 'Please take your morning dose now.',
    required: false,
  })
  @IsOptional()
  @IsString()
  custom_body?: string;

  @ApiProperty({
    description: 'Channel used for this notification',
    enum: NotificationChannel,
    example: NotificationChannel.PUSH,
  })
  @IsEnum(NotificationChannel)
  channel: NotificationChannel;

  @ApiProperty({
    description: 'Current notification status',
    enum: NotificationStatus,
    example: NotificationStatus.SENT,
  })
  @IsEnum(NotificationStatus)
  status: NotificationStatus;

  @ApiProperty({
    description: 'Creation timestamp (ISO-8601 UTC)',
    example: '2026-01-15T08:00:00Z',
    format: 'date-time',
  })
  @IsDate()
  created_at: Date;

  @ApiProperty({
    description: 'Send timestamp (ISO-8601 UTC)',
    example: '2026-01-15T08:00:05Z',
    required: false,
    format: 'date-time',
  })
  @IsOptional()
  @IsDate()
  sent_at?: Date;

  @ApiProperty({
    description: 'Delivery confirmation timestamp (ISO-8601 UTC)',
    example: '2026-01-15T08:00:10Z',
    required: false,
    format: 'date-time',
  })
  @IsOptional()
  @IsDate()
  delivered_at?: Date;
}
