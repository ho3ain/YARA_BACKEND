import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({
    description: 'Whether email notifications are enabled',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  email_enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Whether push notifications are enabled',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  push_enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Whether SMS notifications are enabled',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  sms_enabled?: boolean;
}
