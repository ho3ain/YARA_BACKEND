import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';

export class CreateRecipientDto {
  @ApiProperty({
    description: 'Recipient nickname (e.g. "Mom", "My BP")',
    example: 'Mom',
    maxLength: 255,
  })
  @IsString()
  @MaxLength(255)
  nickname: string;

  @ApiProperty({
    description: 'Avatar URL',
    example: 'https://cdn.example.com/avatars/mom.png',
    required: false,
    format: 'url',
  })
  @IsOptional()
  @IsUrl()
  avatar_url?: string;

  @ApiProperty({
    description: 'Whether this recipient is the actor (self)',
    example: false,
    required: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  is_self?: boolean;
}
