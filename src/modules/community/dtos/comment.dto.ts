import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateCommentDto {
  @IsUUID()
  @IsOptional()
  parent_comment_id?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(3000)
  body!: string;
}

export class UpdateCommentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(3000)
  body!: string;
}
