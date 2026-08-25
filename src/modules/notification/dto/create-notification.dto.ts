import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, IsString, IsOptional, IsArray, IsEnum } from 'class-validator';

import { NotificationChannel } from '../enums/notification-channel.enum';

export class CreateNotificationDto {
  @ApiProperty({
    description: 'The User (recipient) to notify',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  user_id: string;

  @ApiProperty({
    description: 'Optional notification template ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsUUID()
  @IsOptional()
  template_id?: string;

  @ApiProperty({
    description: 'Custom subject (overrides template subject)',
    example: 'Time to take your medication',
    required: false,
  })
  @IsString()
  @IsOptional()
  custom_subject?: string;

  @ApiProperty({
    description: 'Custom body (overrides template body)',
    example: 'Please take your morning dose now.',
    required: false,
  })
  @IsString()
  @IsOptional()
  custom_body?: string;

  @ApiProperty({
    description: 'Notification channels to send through',
    enum: NotificationChannel,
    isArray: true,
    example: [NotificationChannel.PUSH, NotificationChannel.EMAIL],
    required: false,
  })
  @IsArray()
  @IsEnum(NotificationChannel, { each: true })
  @IsOptional()
  channels?: NotificationChannel[];

  @ApiProperty({
    description: 'Optional MedicationPlan reference',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsUUID()
  @IsOptional()
  medication_plan_id?: string;

  @ApiProperty({
    description: 'Optional PatientMedication reference',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsUUID()
  @IsOptional()
  patient_medication_id?: string;
}
