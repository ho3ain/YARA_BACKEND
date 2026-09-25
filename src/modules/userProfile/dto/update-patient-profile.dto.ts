import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import {
  ALLOWED_AVATAR_ICONS,
  AVATAR_COLOR_HEX_PATTERN,
} from './avatar-preset.constants';

export class UpdatePatientProfileDto {
  @ApiProperty({
    description: 'Patient first name',
    example: 'John',
    maxLength: 100,
  })
  @IsString()
  @Length(1, 100)
  first_name: string;

  @ApiProperty({
    description: 'Patient last name',
    example: 'Doe',
    maxLength: 100,
  })
  @IsString()
  @Length(1, 100)
  last_name: string;

  @ApiProperty({
    description: 'Date of birth (ISO-8601 date)',
    example: '1990-05-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  date_of_birth?: string;

  @ApiProperty({
    description: 'Gender',
    example: 'male',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  gender?: string;

  @ApiProperty({
    description: 'Profile picture URL',
    required: false,
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  profile_picture_url?: string;

  @ApiProperty({
    description: 'Preferred language (ISO 639-1)',
    example: 'fa',
    required: false,
    minLength: 2,
    maxLength: 10,
  })
  @IsOptional()
  @IsString()
  @Length(2, 10)
  preferred_language?: string;

  @ApiProperty({
    description: 'IANA timezone identifier',
    example: 'Asia/Tehran',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  timezone?: string;

  @ApiProperty({
    description: 'Display nickname',
    example: 'Johnny',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  nickname?: string;

  @ApiProperty({
    description:
      'Avatar background color (strict #RRGGBB hex from the curated YARA set; null clears it)',
    example: '#7358E8',
    required: false,
    maxLength: 7,
  })
  // P6 §9 — the avatar is user-controlled input: format is enforced with an
  // anchored hex pattern (no URLs/SVG/CSS survive), `null` explicitly clears.
  @ValidateIf((_o, value) => value !== null && value !== undefined)
  @Matches(AVATAR_COLOR_HEX_PATTERN, {
    message: 'avatar_color must be a #RRGGBB hex color',
  })
  @IsOptional()
  avatar_color?: string | null;

  @ApiProperty({
    description: 'Avatar icon id from the curated allowlist (null clears it)',
    example: 'Heart',
    required: false,
    enum: [...ALLOWED_AVATAR_ICONS],
  })
  // P6 §9 — icon ids are an ALLOWLIST, not free text: an unknown or hostile
  // identifier is rejected before it ever reaches the entity.
  @ValidateIf((_o, value) => value !== null && value !== undefined)
  @IsIn(ALLOWED_AVATAR_ICONS as unknown as string[], {
    message: 'avatar_icon must be one of the curated avatar icons',
  })
  @IsOptional()
  avatar_icon?: string | null;
}
