import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength } from 'class-validator';

export class RegisterDeviceDto {
  @ApiProperty({ description: 'Push Notification Token (FCM/APNs/Expo)' })
  @IsString()
  @MaxLength(255)
  device_token: string;

  @ApiProperty({ description: 'Platform (ios, android, web)' })
  @IsString()
  @IsIn(['ios', 'android', 'web'])
  platform: string;
}
