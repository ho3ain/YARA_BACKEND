import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import {
  CONTENT_CAMPAIGN_CHANNELS,
  CONTENT_CAMPAIGN_PLACEMENTS,
  CONTENT_CAMPAIGN_STATUSES,
  ContentCampaignPlacement,
  ContentCampaignStatus,
} from '../enums/content-campaign.enum';

const ISO_8601 =
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Shared by the campaign admin surface and the audience endpoints. */
export class AudienceRuleNodeDto {
  @ApiProperty({
    description:
      'A nested AND/OR/NOT tree over the supported facts, e.g. { op: "AND", children: [{ op: "NOT", child: { fact: "MEDICATION", value: { medication_id: "…" } } }] }. SQL strings are refused.',
    additionalProperties: true,
  })
  @IsObject()
  rule!: Record<string, unknown>;
}

export class UpsertSegmentDto extends AudienceRuleNodeDto {
  @ApiPropertyOptional({
    description: 'omit on create; the id of the segment to edit',
  })
  @IsOptional()
  @IsUUID('4')
  segment_id?: string;

  @ApiProperty({ maxLength: 128 }) @IsString() @MaxLength(128) slug!: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) name!: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  purpose?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  enabled?: boolean;
}

export class CreateCampaignDto {
  @ApiProperty({ maxLength: 128 }) @IsString() @MaxLength(128) slug!: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) name!: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  objective?: string;

  @ApiProperty({ enum: CONTENT_CAMPAIGN_PLACEMENTS })
  @IsIn(CONTENT_CAMPAIGN_PLACEMENTS as readonly string[])
  placement!: ContentCampaignPlacement;

  @ApiPropertyOptional({ enum: CONTENT_CAMPAIGN_CHANNELS })
  @IsOptional()
  @IsIn(CONTENT_CAMPAIGN_CHANNELS as readonly string[])
  channel?: (typeof CONTENT_CAMPAIGN_CHANNELS)[number];

  @ApiPropertyOptional({
    description: 'the article the campaign points a reader at',
  })
  @IsOptional()
  @IsUUID('4')
  article_id?: string;

  @ApiPropertyOptional({
    description: 'a saved audience definition this campaign inherits',
  })
  @IsOptional()
  @IsUUID('4')
  segment_id?: string;

  @ApiPropertyOptional({
    description: 'id of a content_action to use as the CTA',
  })
  @IsOptional()
  @IsUUID('4')
  cta_action_id?: string;

  @ApiPropertyOptional({ description: 'ISO 8601' })
  @IsOptional()
  @IsString()
  @Matches(ISO_8601)
  start_at?: string;
  @ApiPropertyOptional({ description: 'ISO 8601' })
  @IsOptional()
  @IsString()
  @Matches(ISO_8601)
  end_at?: string;
  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 20,
    description: '0 means no per-user limit',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  impression_cap_per_user_daily?: number;

  @ApiPropertyOptional({
    description:
      'refused on purpose: a campaign is created as DRAFT and activated through the status endpoint',
  })
  @IsOptional()
  status?: unknown;
}

export class UpdateCampaignDto {
  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  objective?: string;

  @ApiPropertyOptional({ enum: CONTENT_CAMPAIGN_PLACEMENTS })
  @IsOptional()
  @IsIn(CONTENT_CAMPAIGN_PLACEMENTS as readonly string[])
  placement?: ContentCampaignPlacement;

  @ApiPropertyOptional() @IsOptional() @IsUUID('4') article_id?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') segment_id?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') cta_action_id?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  impression_cap_per_user_daily?: number;

  @ApiPropertyOptional({
    description: 'refused on purpose; use the status endpoint',
  })
  @IsOptional()
  status?: unknown;
}

export class ScheduleCampaignDto {
  @ApiPropertyOptional({ description: 'ISO 8601' })
  @IsOptional()
  @IsString()
  @Matches(ISO_8601)
  start_at?: string;
  @ApiPropertyOptional({ description: 'ISO 8601' })
  @IsOptional()
  @IsString()
  @Matches(ISO_8601)
  end_at?: string;
  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}

export class ChangeCampaignStatusDto {
  @ApiProperty({ enum: CONTENT_CAMPAIGN_STATUSES })
  @IsIn(CONTENT_CAMPAIGN_STATUSES as readonly string[])
  status!: ContentCampaignStatus;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class PreviewCampaignDto {
  @ApiProperty({ description: 'the reader to evaluate this campaign for' })
  @IsUUID('4')
  user_id!: string;
}

export class CampaignInteractionDto {
  @ApiProperty({
    enum: ['CAMPAIGN_IMPRESSION', 'CAMPAIGN_CLICK', 'CAMPAIGN_DISMISS'],
  })
  @IsIn(['CAMPAIGN_IMPRESSION', 'CAMPAIGN_CLICK', 'CAMPAIGN_DISMISS'])
  kind!: 'CAMPAIGN_IMPRESSION' | 'CAMPAIGN_CLICK' | 'CAMPAIGN_DISMISS';

  @ApiPropertyOptional({ maxLength: 16 })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  surface?: string;
}
