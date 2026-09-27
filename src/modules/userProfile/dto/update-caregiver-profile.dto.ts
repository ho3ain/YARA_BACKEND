import { ApiProperty } from '@nestjs/swagger';
import {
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

export class UpdateCaregiverProfileDto {
  @ApiProperty({
    description: 'Caregiver first name',
    example: 'Jane',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  first_name?: string;

  @ApiProperty({
    description: 'Caregiver last name',
    example: 'Doe',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  last_name?: string;

  @ApiProperty({
    description: 'Relationship to the patient (e.g. "Mother", "Spouse", "Doctor")',
    example: 'Spouse',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  relationship_to_patient?: string;

  @ApiProperty({
    description: 'Profile picture URL',
    example: 'https://cdn.example.com/avatars/jane.png',
    required: false,
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  profile_picture_url?: string;

  @ApiProperty({
    description:
      'Avatar background color (strict #RRGGBB hex from the curated YARA set; null clears it)',
    example: '#7358E8',
    required: false,
    maxLength: 7,
  })
  // B8 — the caregiver avatar is the SAME user-controlled input as the
  // patient's (P6 §9): anchored hex pattern, `null` explicitly clears. No
  // URL/SVG/CSS string survives this gate.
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
  // B8 — icon ids are an ALLOWLIST, not free text; an unknown or hostile
  // identifier is rejected before it reaches the entity.
  @ValidateIf((_o, value) => value !== null && value !== undefined)
  @IsIn(ALLOWED_AVATAR_ICONS as unknown as string[], {
    message: 'avatar_icon must be one of the curated avatar icons',
  })
  @IsOptional()
  avatar_icon?: string | null;
}
