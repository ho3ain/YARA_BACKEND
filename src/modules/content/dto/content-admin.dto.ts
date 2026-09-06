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
  ContentActionKind,
  ContentSlotPosition,
} from '../enums/content-slot.enum';
import {
  CONTENT_ARTICLE_TYPES,
  CONTENT_BEHAVIOR_CONTEXTS,
  CONTENT_SOURCE_KINDS,
} from '../enums/content-status.enum';
import type {
  ContentArticleType,
  ContentBehaviorContext,
  ContentSourceKind,
} from '../enums/content-status.enum';

const ISO_8601 =
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export class ArticleLinksDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  topic_ids?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  tag_ids?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  condition_ids?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  medication_ids?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  symptom_ids?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  health_goal_ids?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  treatment_stage_ids?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  journey_ids?: string[];
}

class ArticleSourceDto {
  @ApiProperty({ maxLength: 400 }) @IsString() @MaxLength(400) title!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  url?: string;

  @ApiPropertyOptional({ enum: [...CONTENT_SOURCE_KINDS] })
  @IsOptional()
  @IsIn([...CONTENT_SOURCE_KINDS])
  kind?: ContentSourceKind;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  publisher?: string;

  @ApiPropertyOptional({
    description: 'date the source itself was published, ISO 8601',
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_8601)
  published_on?: string;
}

/** `POST /content/admin/articles` — body, links and sources together. */
export class CreateArticleDto {
  @ApiProperty({ maxLength: 300 }) @IsString() @MaxLength(300) title!: string;
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) summary!: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) slug!: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  cover_url?: string;
  @ApiProperty({ maxLength: 10, default: 'fa' })
  @IsString()
  @MaxLength(10)
  language!: string;
  @ApiProperty() @IsUUID('4') author_user_id!: string;

  @ApiPropertyOptional({
    description:
      'editorial body; the app renders it, it is never a template from the client',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60000)
  body?: string;

  @ApiPropertyOptional({ type: ArticleLinksDto })
  @IsOptional()
  @IsObject()
  links?: ArticleLinksDto;
  @ApiPropertyOptional({ type: [ArticleSourceDto] })
  @IsOptional()
  @IsArray()
  sources?: ArticleSourceDto[];
  @ApiPropertyOptional({ minimum: 1, maximum: 240 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(240)
  reading_minutes?: number;

  @ApiPropertyOptional({ enum: [...CONTENT_ARTICLE_TYPES] })
  @IsOptional()
  @IsIn([...CONTENT_ARTICLE_TYPES])
  content_type?: ContentArticleType;

  @ApiPropertyOptional({
    enum: [...CONTENT_BEHAVIOR_CONTEXTS],
    type: [String],
    description:
      'the life situation this article was written for; matched against the reader rows',
  })
  @IsOptional()
  @IsArray()
  @IsIn([...CONTENT_BEHAVIOR_CONTEXTS], { each: true })
  behavior_context?: ContentBehaviorContext[];

  @ApiPropertyOptional({
    description: 'ISO 8601; with seasonal_to it marks a limited-run article',
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_8601)
  seasonal_from?: string;

  @ApiPropertyOptional({ description: 'ISO 8601' })
  @IsOptional()
  @IsString()
  @Matches(ISO_8601)
  seasonal_to?: string;

  @ApiPropertyOptional({
    description: 'a saved segment whose audience this article inherits',
  })
  @IsOptional()
  @IsUUID('4')
  segment_id?: string;

  @ApiPropertyOptional({
    description: 'one of `topic_ids`: the classification the feed leans on',
  })
  @IsOptional()
  @IsUUID('4')
  main_topic_id?: string;
}

export class UpdateArticleDto {
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  summary?: string;
  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  slug?: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  cover_url?: string;
  @ApiPropertyOptional({ maxLength: 60000 })
  @IsOptional()
  @IsString()
  @MaxLength(60000)
  body?: string;
  @ApiPropertyOptional({ maxLength: 10 })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') author_user_id?: string;
  @ApiPropertyOptional({ type: ArticleLinksDto })
  @IsOptional()
  @IsObject()
  links?: ArticleLinksDto;
  @ApiPropertyOptional({ type: [ArticleSourceDto] })
  @IsOptional()
  @IsArray()
  sources?: ArticleSourceDto[];
  @ApiPropertyOptional({ minimum: 1, maximum: 240 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(240)
  reading_minutes?: number;

  @ApiPropertyOptional() @IsOptional() @IsUUID('4') main_topic_id?: string;
}

export class ChangeArticleStatusDto {
  @ApiProperty({
    enum: [
      'DRAFT',
      'READY_FOR_REVIEW',
      'APPROVED',
      'SCHEDULED',
      'PUBLISHED',
      'ARCHIVED',
    ],
  })
  @IsIn([
    'DRAFT',
    'READY_FOR_REVIEW',
    'APPROVED',
    'SCHEDULED',
    'PUBLISHED',
    'ARCHIVED',
  ])
  to!: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'record the medication safety review as part of this move. Only the move to PUBLISHED reads it, ' +
      'and the publish gate refuses a medication-related article until it is set: the stamp is the ' +
      "reviewer's decision, and it is stored together with who made it",
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  safety_review?: boolean;
}

export class ScheduleArticleDto {
  @ApiProperty({
    description: 'ISO 8601 date-time, must be in the future',
    examples: ['2026-09-10T09:00:00Z'],
  })
  @IsString()
  @Matches(ISO_8601, { message: 'scheduled_at must be an ISO 8601 date-time' })
  scheduled_at!: string;

  @ApiPropertyOptional({
    description:
      'Records the clinical sign-off at the same time the publication is queued. The publish gate demands ' +
      'the review and the scheduler runs that same gate, so without a door to record it here, content that ' +
      'has never been published could never be scheduled.',
    type: Boolean,
  })
  @IsOptional()
  @IsBoolean()
  safety_review?: boolean;
}

export class UpsertAudienceRuleDto {
  @ApiPropertyOptional({ description: 'existing rule id, when editing' })
  @IsOptional()
  @IsUUID('4')
  rule_id?: string;

  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) name!: string;

  @ApiProperty({ enum: ['INCLUDE', 'EXCLUDE'] })
  @IsIn(['INCLUDE', 'EXCLUDE'])
  effect!: 'INCLUDE' | 'EXCLUDE';

  @ApiProperty({
    description: 'nested AND/OR/NOT tree over the supported facts — never SQL',
  })
  @IsObject()
  rule!: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'required for EXCLUDE: why a reader is kept away from this content',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  priority?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  enabled?: boolean;
}

/** Estimate a rule that has not been saved yet — the admin "check size" button. */
export class EstimateAudienceRuleDto {
  @ApiProperty() @IsObject() rule!: Record<string, unknown>;
}

export class AttachProductDto {
  @ApiProperty({
    description:
      'real medication id from medication.medications — a name is not accepted',
  })
  @IsUUID('4')
  medication_id!: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID('4') slot_id?: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  sort_order?: number;
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  enabled?: boolean;
}

export class UpsertSlotDto {
  @ApiPropertyOptional({ description: 'existing slot id, when editing' })
  @IsOptional()
  @IsUUID('4')
  slot_id?: string;

  @ApiProperty({
    description: 'the reusable content_action row this slot points at',
  })
  @IsUUID('4')
  action_id!: string;

  @ApiProperty({ enum: ContentSlotPosition })
  @IsIn(Object.values(ContentSlotPosition))
  position!: ContentSlotPosition;

  @ApiPropertyOptional({ minimum: 1, maximum: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  sort_order?: number;

  @ApiPropertyOptional({
    description: 'optional audience rule that gates this slot for a reader',
  })
  @IsOptional()
  @IsObject()
  display_condition?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'what to show instead when the target is not eligible',
  })
  @IsOptional()
  @IsUUID('4')
  fallback_action_id?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  required?: boolean;
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  enabled?: boolean;
}

export class UpsertActionDto {
  @ApiProperty({
    maxLength: 120,
    description: 'stable editorial code, unique per action',
  })
  @IsString()
  @MaxLength(120)
  code!: string;

  @ApiProperty({ enum: ContentActionKind })
  @IsIn(Object.values(ContentActionKind))
  kind!: ContentActionKind;

  @ApiProperty({ maxLength: 200 }) @IsString() @MaxLength(200) title!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    description:
      'target reference, validated per kind — ids only, never free text',
  })
  @IsOptional()
  @IsObject()
  target?: Record<string, unknown>;
}

/**
 * `POST /content/admin/ranking-config` — the dial panel for ranking and slots.
 *
 * Weights are plain numbers with no units, because their only meaning is
 * relative; the product weight is clamped server-side no matter what arrives
 * here, and there is no field for a price, a margin or a revenue target because
 * those columns do not exist in this database.
 */
export class UpdateRankingConfigDto {
  @ApiPropertyOptional({
    description: 'partial: names must come from the published weight set',
  })
  @IsOptional()
  @IsObject()
  weights?: Record<string, number>;

  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  diversity_max_per_topic?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  diversity_max_per_content_type?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 10,
    description: 'how many enabled slots one article may carry',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  max_active_slots?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 90,
    description: 'days an already-impressed article is held back',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  seen_cooldown_days?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 365,
    description: 'days a hide or less-like signal suppresses',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  suppression_days?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 180,
    description: 'half-life of the recency component, in days',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(180)
  recency_half_life_days?: number;
}

/**
 * The body of "what would this reader see". A DTO rather than an inline object
 * type, so the whitelist validation pipe applies to it: an admin asking about a
 * reader is the one place a user id arrives from a client, and it has to be a uuid
 * and nothing else.
 */
export class PreviewArticleDto {
  @ApiPropertyOptional({
    description:
      'the reader to evaluate this article for; omit it to preview the article as the signed-in admin',
  })
  @IsOptional()
  @IsUUID('4')
  user_id?: string;
}
