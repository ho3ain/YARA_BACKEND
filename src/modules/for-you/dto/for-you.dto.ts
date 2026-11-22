import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEnum, IsNumber, IsOptional, IsString } from 'class-validator';

export class ForYouFeedQueryDto {
  @ApiPropertyOptional({ description: 'Specific specialty filter' })
  @IsOptional()
  @IsString()
  specialty?: string;

  @ApiPropertyOptional({ description: 'City location filter' })
  @IsOptional()
  @IsString()
  city?: string;
}

export class ForYouRecommendationItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  category: string;

  @ApiProperty()
  title: string;

  @ApiPropertyOptional()
  subtitle?: string;

  @ApiProperty()
  description: string;

  @ApiPropertyOptional()
  badge?: string;

  @ApiProperty()
  icon: string;

  @ApiPropertyOptional()
  specialtyKey?: string;

  @ApiProperty()
  reason: {
    code: string;
    humanExplanation: string;
    evidenceSource: string;
    verifiedAt: string;
    rulesVersion: string;
  };

  @ApiProperty()
  action: {
    type: string;
    ctaLabel: string;
    route?: string;
    params?: Record<string, unknown>;
  };

  @ApiProperty()
  priorityScore: number;

  @ApiProperty()
  createdAt: string;
}

export class ForYouFeedResponseDto {
  @ApiProperty({ type: [ForYouRecommendationItemDto] })
  recommendations: ForYouRecommendationItemDto[];

  @ApiProperty()
  sections: Record<string, ForYouRecommendationItemDto[]>;

  @ApiProperty()
  rulesVersion: string;

  @ApiProperty()
  isPersonalized: boolean;

  @ApiProperty()
  generatedAt: string;
}

export class ForYouFeedbackDto {
  @ApiProperty()
  @IsString()
  recommendationId: string;

  @ApiProperty({ enum: ['dismissed', 'completed', 'helpful', 'not_helpful'] })
  @IsString()
  action: 'dismissed' | 'completed' | 'helpful' | 'not_helpful';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reasonText?: string;
}

export class ForYouPreferencesDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  favoriteSpecialties?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  preferredModality?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  doctorGenderPreference?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  healthGoals?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  personalizationLevel?: string;
}

export class ForYouConsentDto {
  @ApiProperty()
  @IsBoolean()
  personalization: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  useExplicitPreferences?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  useInteractions?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  useAuthorizedCareContext?: boolean;
}
