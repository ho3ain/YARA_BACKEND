import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class RefreshTokenDto {
  @ApiProperty({
    description:
      'Refresh token issued by the login or refresh endpoint. Sent in the request body (NOT in a header or cookie).',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  })
  @IsNotEmpty({ message: 'AUTH.REFRESH_TOKEN_REQUIRED' })
  @IsString()
  refresh_token: string;
}
