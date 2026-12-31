import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  MaxLength,
  IsArray,
  IsBoolean,
  IsNumber,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import {
  PostType,
  PostStatus,
  ScientificReviewStatus,
  EvidenceType,
  ReviewerQualificationStatus,
} from '../constants/community.constants';

export class CreatePostDto {
  @IsEnum(PostType)
  @IsOptional()
  post_type?: PostType;

  @IsString()
  @IsOptional()
  @MaxLength(300)
  title?: string;

  @IsString()
  @IsOptional()
  summary?: string;

  @IsString()
  @IsNotEmpty()
  body!: string;

  @IsString()
  @IsOptional()
  featured_image_url?: string;

  @IsString()
  @IsOptional()
  specialty?: string;

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  topics?: string[];

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  media_keys?: string[];

  @IsEnum(PostStatus)
  @IsOptional()
  status?: PostStatus;

  @IsOptional()
  poll_data?: any;

  @IsOptional()
  seo_data?: any;

  @IsOptional()
  references_data?: any[];

  @IsOptional()
  references?: any[];

  @IsOptional()
  @IsBoolean()
  is_sponsored?: boolean;

  @IsOptional()
  @IsString()
  sponsor_name?: string;

  @IsOptional()
  @IsString()
  conflict_of_interest_declaration?: string;
}

export class UpdatePostDto {
  @IsString()
  @IsOptional()
  @MaxLength(300)
  title?: string;

  @IsString()
  @IsOptional()
  summary?: string;

  @IsString()
  @IsOptional()
  body?: string;

  @IsString()
  @IsOptional()
  featured_image_url?: string;

  @IsString()
  @IsOptional()
  specialty?: string;

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  topics?: string[];

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  media_keys?: string[];

  @IsString()
  @IsOptional()
  @MaxLength(255)
  edit_summary?: string;

  @IsOptional()
  seo_data?: any;

  @IsOptional()
  references_data?: any[];
}

export class AnalyzeSeoDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsString()
  @IsOptional()
  slug?: string;

  @IsString()
  @IsOptional()
  summary?: string;

  @IsString()
  @IsOptional()
  seo_title?: string;

  @IsString()
  @IsOptional()
  seo_description?: string;

  @IsString()
  @IsOptional()
  focus_keyword?: string;

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  related_keywords?: string[];

  @IsString()
  @IsOptional()
  body_markdown?: string;

  @IsArray()
  @IsOptional()
  blocks?: any[];

  @IsString()
  @IsOptional()
  language?: 'fa' | 'en';
}

export class AnalyzeReadabilityDto {
  @IsString()
  @IsNotEmpty()
  text!: string;

  @IsString()
  @IsOptional()
  language?: 'fa' | 'en';
}

export class AnalyzeMedicalSafetyDto {
  @IsString()
  @IsNotEmpty()
  text!: string;

  @IsArray()
  @IsOptional()
  blocks?: any[];
}

export class ScientificReviewInviteDto {
  @IsUUID()
  @IsNotEmpty()
  reviewer_user_id!: string;

  @IsString()
  @IsOptional()
  scope?: string;
}

export class SubmitReviewSuggestionDto {
  @IsNumber()
  @IsOptional()
  block_index?: number;

  @IsString()
  @IsOptional()
  original_text?: string;

  @IsString()
  @IsNotEmpty()
  proposed_text!: string;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class RespondReviewSuggestionDto {
  @IsString()
  @IsNotEmpty()
  suggestion_id!: string;

  @IsEnum(['ACCEPTED', 'REJECTED'])
  @IsNotEmpty()
  decision!: 'ACCEPTED' | 'REJECTED';
}

export class CompleteScientificReviewDto {
  @IsBoolean()
  @IsNotEmpty()
  conflict_of_interest_declared!: boolean;

  @IsBoolean()
  @IsNotEmpty()
  is_public_attributed!: boolean;

  @IsString()
  @IsOptional()
  review_summary?: string;
}

export class UpdateAuthorPolicyDto {
  @IsBoolean()
  @IsNotEmpty()
  mandatory_pre_approval!: boolean;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class UpdateReviewerQualificationDto {
  @IsEnum(ReviewerQualificationStatus)
  @IsNotEmpty()
  status!: ReviewerQualificationStatus;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class ReviewPendingPostDto {
  @IsEnum(['APPROVE', 'REJECT', 'REQUEST_CHANGES'])
  @IsNotEmpty()
  decision!: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES';

  @IsString()
  @IsOptional()
  feedback_note?: string;
}

export class LockCommentsDto {
  @ApiProperty({
    description: 'Whether new comments are blocked for this post',
    example: true,
  })
  @IsBoolean()
  @IsNotEmpty()
  locked!: boolean;
}

export class PinPostDto {
  @ApiProperty({
    description: 'Whether this post is pinned in its community feed',
    example: true,
  })
  @IsBoolean()
  @IsNotEmpty()
  pinned!: boolean;
}
