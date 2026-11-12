import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class TargetPreferenceDto {
  @ApiPropertyOptional({ description: 'defaults to the article in the path' })
  @IsOptional()
  @IsString()
  target_id?: string;

  @ApiPropertyOptional({ enum: ['ARTICLE', 'TOPIC', 'TAG'] })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  target_type?: 'ARTICLE' | 'TOPIC' | 'TAG';
}

export class ContentFeedbackDto extends TargetPreferenceDto {
  @ApiProperty({
    enum: [
      'HELPFUL',
      'NOT_HELPFUL',
      'TOO_LONG',
      'TOO_SIMPLE',
      'NOT_INTERESTED',
    ],
  })
  @IsString()
  @MaxLength(24)
  feedback!:
    'HELPFUL' | 'NOT_HELPFUL' | 'TOO_LONG' | 'TOO_SIMPLE' | 'NOT_INTERESTED';

  @ApiPropertyOptional({
    description: 'short reason code; free text is not accepted here',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  reason?: string;
}

export class UpdateContentSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  personalization_enabled?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 20,
    description:
      'Hard cap on how often one article may be shown to this reader in a UTC day. 0 is taken literally: ' +
      'an article is shown no times, so the feed comes back empty rather than ignoring the setting.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  per_article_daily_cap?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  daily_impression_cap?: number;
}
