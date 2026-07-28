import { IsDateString, IsOptional, IsString, Length } from 'class-validator';

export class UpdatePatientProfileDto {
  @IsString()
  @Length(1, 100)
  first_name: string;

  @IsString()
  @Length(1, 100)
  last_name: string;

  @IsOptional()
  @IsDateString()
  date_of_birth?: string;

  @IsOptional()
  @IsString()
  @Length(1, 50)
  gender?: string;

  @IsOptional()
  @IsString()
  profile_picture_url?: string;

  @IsOptional()
  @IsString()
  @Length(2, 10)
  preferred_language?: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsString()
  nickname?: string;

  @IsOptional()
  @IsString()
  avatar_color?: string;

  @IsOptional()
  @IsString()
  avatar_icon?: string;
}
