import { ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsBoolean,
  IsObject,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

// این کلاس می‌تواند برای موارد پیچیده‌تر مانند تنظیمات پروفایل استفاده شود
// class AvatarConfig {
//     @IsString()
//     @IsOptional()
//     color?: string;

//     @IsString()
//     @IsOptional()
//     icon?: string;
// }

export class UpdateUserDto {
  @ApiProperty({
    description: 'User preferred language (ISO 639-1 code)',
    example: 'fa',
    required: false,
  })
  @IsString()
  @IsOptional() // زبان ترجیحی اختیاری است
  readonly preferred_language?: string;

  // مثال: اگر بخواهید تنظیمات آواتار را هم آپدیت کنید
  // @IsOptional()
  // @ValidateNested()
  // @Type(() => AvatarConfig)
  // readonly avatar?: AvatarConfig;

  // مثال: اگر بخواهید وضعیت onboarding را هم از اینجا آپدیت کنید (هرچند یک endpoint جداگانه هم داریم)
  // @IsBoolean()
  // @IsOptional()
  // readonly onboarding_completed?: boolean;
}
