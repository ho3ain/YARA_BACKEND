import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { ContentInteractionKind } from '../enums/content-interaction.enum';

/**
 * The only body a reader sends. There is deliberately no free-text field here:
 * the article id is the payload, and a comment belongs to a moderation surface,
 * not to an interaction row that might be read back next to clinical data.
 */
export class RecordInteractionDto {
  @ApiProperty({ enum: ContentInteractionKind })
  @IsIn(Object.values(ContentInteractionKind))
  kind!: ContentInteractionKind;

  @ApiPropertyOptional({ description: 'article the interaction is about; implied on article routes' })
  @IsOptional()
  @IsString()
  article_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  target_id?: string;

  @ApiPropertyOptional({ description: 'why the article was not helpful — a code, not prose' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  reason?: string;

  @ApiPropertyOptional({ description: 'seconds the article was on screen' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  read_seconds?: string;
}
