import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * PATCH /auth/settings body — the account-level half of the app's Preferences
 * screen (SET-005).
 *
 * Everything is optional so a single toggle can be saved without the client
 * having to resend the whole object (and without a partial UI write silently
 * resetting another setting).
 *
 * Validation is not cosmetic: `timezone` is checked against the IANA database by
 * the service (a bad zone would move every reminder by hours), and
 * `repeat_interval_minutes`-style enums are closed sets here, so a caller
 * cannot store a value the app then has to invent behaviour for.
 */
const CLOCK_FORMATS = ['device', '12h', '24h'] as const;
const WEIGHT_UNITS = ['kg', 'lb'] as const;
const HEIGHT_UNITS = ['cm', 'ft_in'] as const;
const TIME_POLICIES = ['scheduled', 'actual'] as const;

export class UpdateUserSettingsDto {
  @ApiPropertyOptional({
    description: 'IANA zone id, e.g. Asia/Tehran. null = follow the device.',
    example: 'Asia/Tehran',
  })
  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @IsString()
  @MaxLength(64)
  timezone?: string | null;

  @ApiPropertyOptional({ enum: CLOCK_FORMATS })
  @IsOptional()
  @IsIn(CLOCK_FORMATS)
  clock_format?: (typeof CLOCK_FORMATS)[number];

  @ApiPropertyOptional({ enum: WEIGHT_UNITS })
  @IsOptional()
  @IsIn(WEIGHT_UNITS)
  weight_unit?: (typeof WEIGHT_UNITS)[number];

  @ApiPropertyOptional({ enum: HEIGHT_UNITS })
  @IsOptional()
  @IsIn(HEIGHT_UNITS)
  height_unit?: (typeof HEIGHT_UNITS)[number];

  @ApiPropertyOptional({
    enum: TIME_POLICIES,
    description:
      'Which timestamp a record counts against: the planned time or the moment it was actually taken.',
  })
  @IsOptional()
  @IsIn(TIME_POLICIES)
  recorded_time_policy?: (typeof TIME_POLICIES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  show_continuous_trends?: boolean;

  @ApiPropertyOptional({ example: 'IR' })
  @IsOptional()
  @Matches(/^[A-Z]{2}$/, {
    message: 'country_code must be an ISO-3166 alpha-2 code',
  })
  country_code?: string;

  @ApiPropertyOptional({ example: 'fa' })
  @IsOptional()
  @Matches(/^[a-z]{2}(-[A-Z]{2})?$/, {
    message: 'preferred_language must be a BCP-47 tag',
  })
  preferred_language?: string | null;

  /**
   * Echoed by the client for optimistic-concurrency detection. A mismatch is
   * reported as 409 so a second device's change is never silently overwritten.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  if_updated_after?: number;
}
