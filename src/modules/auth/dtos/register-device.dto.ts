import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RegisterDeviceDto {
  @ApiProperty({ description: 'Push Notification Token (FCM/APNs/Expo)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  device_token: string;

  @ApiProperty({ description: 'Platform (ios, android, web)' })
  @IsString()
  @IsIn(['ios', 'android', 'web'])
  platform: string;
}

/** The token is scoped by the authenticated principal, never by client user ID. */
export class UnregisterDeviceDto {
  @ApiProperty({ description: 'Push token to disable for the current user' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  device_token: string;
}
