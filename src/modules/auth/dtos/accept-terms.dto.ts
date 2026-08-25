import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty } from 'class-validator';

export class AcceptTermsDto {
  @ApiProperty({
    description: 'Version of terms and conditions the user is accepting',
    example: 'v1.2.0',
  })
  @IsString()
  @IsNotEmpty()
  readonly termsVersion: string;
}
