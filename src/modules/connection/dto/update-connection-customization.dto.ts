import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateConnectionCustomizationDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  custom_alias?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  theme_color?: string | null;
}
