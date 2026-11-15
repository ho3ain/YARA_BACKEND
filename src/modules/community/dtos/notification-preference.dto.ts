import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateCommunityNotificationPreferencesDto {
  @IsBoolean()
  @IsOptional()
  announcements_enabled?: boolean;

  @IsBoolean()
  @IsOptional()
  educational_enabled?: boolean;

  @IsBoolean()
  @IsOptional()
  comments_enabled?: boolean;

  @IsBoolean()
  @IsOptional()
  mentions_enabled?: boolean;
}
