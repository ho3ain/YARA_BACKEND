import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  MaxLength,
  IsArray,
  IsBoolean,
} from 'class-validator';
import { PostType, PostStatus } from '../constants/community.constants';

export class CreatePostDto {
  @IsEnum(PostType)
  @IsOptional()
  post_type?: PostType;

  @IsString()
  @IsOptional()
  @MaxLength(300)
  title?: string;

  @IsString()
  @IsNotEmpty()
  body!: string;

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  media_keys?: string[];

  @IsEnum(PostStatus)
  @IsOptional()
  status?: PostStatus;
}

export class UpdatePostDto {
  @IsString()
  @IsOptional()
  @MaxLength(300)
  title?: string;

  @IsString()
  @IsOptional()
  body?: string;

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  media_keys?: string[];

  @IsString()
  @IsOptional()
  @MaxLength(255)
  edit_summary?: string;
}

export class LockCommentsDto {
  @IsBoolean()
  @IsNotEmpty()
  locked!: boolean;
}

export class PinPostDto {
  @IsBoolean()
  @IsNotEmpty()
  pinned!: boolean;
}
