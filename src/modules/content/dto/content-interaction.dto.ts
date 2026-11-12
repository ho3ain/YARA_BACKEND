import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

import {
  ContentInteractionKind,
  ContentInteractionSurface,
} from '../enums/content-interaction.enum';

/**
 * The only body a reader sends. There is deliberately no free-text field here:
 * the article id is the payload, and a comment belongs to a moderation surface,
 * not to an interaction row that might be read back next to clinical data.
 */
export class RecordInteractionDto {
  @ApiProperty({ enum: ContentInteractionKind })
  @IsIn(Object.values(ContentInteractionKind))
  kind!: ContentInteractionKind;

  @ApiPropertyOptional({
    description: 'article the interaction is about; implied on article routes',
  })
  @IsOptional()
  @IsString()
  article_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  target_id?: string;

  @ApiPropertyOptional({
    description: 'why the article was not helpful — a code, not prose',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  reason?: string;

  @ApiPropertyOptional({
    description: 'the action slot a CTA_CLICK or PRODUCT_CLICK refers to',
  })
  @IsOptional()
  @IsUUID('4')
  slot_id?: string;

  @ApiPropertyOptional({ enum: ContentInteractionSurface })
  @IsOptional()
  @IsIn(Object.values(ContentInteractionSurface))
  surface?: ContentInteractionSurface;

  @ApiPropertyOptional({ description: 'seconds the article was on screen' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  read_seconds?: string;
}
