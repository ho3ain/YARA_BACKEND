import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';

export class UpdateRecipientDto {
  @ApiProperty({
    description: 'New recipient nickname',
    example: 'Mom',
    required: false,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  nickname?: string;

  @ApiProperty({
    description: 'New avatar URL',
    example: 'https://cdn.example.com/avatars/mom.png',
    required: false,
    format: 'url',
  })
  @IsOptional()
  @IsUrl()
  avatar_url?: string;

  @ApiProperty({
    description: 'Whether the recipient is active',
    example: true,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
