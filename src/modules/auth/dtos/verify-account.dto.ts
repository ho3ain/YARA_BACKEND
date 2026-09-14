import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class VerifyAccountDto {
  @ApiProperty({
    description: 'Account verification token (received via email/SMS)',
    example: 'abc123def456...',
  })
  @IsNotEmpty({ message: 'AUTH.VERIFY_TOKEN_REQUIRED' })
  @IsString()
  token: string;
}
