import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateProfessionDto {
  @ApiProperty({ example: 'PR-MED' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 50)
  code: string;

  @ApiProperty({ example: 'پزشکی و جراحی' })
  @IsString()
  @IsNotEmpty()
  @Length(2, 150)
  name_fa: string;

  @ApiProperty({ example: 'Medicine & Surgery' })
  @IsString()
  @IsNotEmpty()
  @Length(2, 150)
  name_en: string;

  @ApiProperty({ example: 'medicine-surgery' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-z0-9-]+$/)
  slug: string;

  @ApiPropertyOptional({ example: 'Stethoscope' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ example: 'پزشکان عمومی، متخصصان بالینی، فوق‌تخصص و فلوشیپ' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'سازمان نظام پزشکی جمهوری اسلامی ایران' })
  @IsOptional()
  @IsString()
  regulatory_body?: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  sort_order?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class SubmitProviderLicenseDto {
  @ApiProperty({ example: 'PR-MED' })
  @IsString()
  @IsNotEmpty()
  profession_code: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 100)
  license_number: string;

  @ApiProperty({ example: 'سازمان نظام پزشکی جمهوری اسلامی ایران' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 200)
  issuing_authority: string;

  @ApiPropertyOptional({ example: '2020-01-01' })
  @IsOptional()
  @IsDateString()
  issue_date?: string;

  @ApiPropertyOptional({ example: '2027-01-01' })
  @IsOptional()
  @IsDateString()
  expiry_date?: string;

  @ApiPropertyOptional({ example: 'https://storage.yara.care/licenses/med-123456.pdf' })
  @IsOptional()
  @IsString()
  verification_document_url?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  conditions_or_restrictions?: string;
}

export class VerifyProviderLicenseDto {
  @ApiProperty({ enum: ['VERIFIED', 'REJECTED', 'SUSPENDED', 'REVOKED', 'EXPIRED'] })
  @IsIn(['VERIFIED', 'REJECTED', 'SUSPENDED', 'REVOKED', 'EXPIRED'])
  status: 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED';

  @ApiPropertyOptional({ example: 'استعلام سیستمی از سامانه نظام پزشکی با موفقیت تأیید شد.' })
  @IsOptional()
  @IsString()
  verification_notes?: string;

  @ApiPropertyOptional({ example: 'فعالیت محدود به مناطق مجاز طرح سلامت' })
  @IsOptional()
  @IsString()
  conditions_or_restrictions?: string;
}

export class SubmitProviderQualificationDto {
  @ApiProperty({ example: 'PR-MED' })
  @IsString()
  @IsNotEmpty()
  profession_code: string;

  @ApiProperty({ example: 'QUAL-ECHO-ADULT' })
  @IsString()
  @IsNotEmpty()
  qualification_code: string;

  @ApiProperty({ example: 'دوره تکمیلی اکوکاردیوگرافی پیشرفته بزرگسالان' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 200)
  title_fa: string;

  @ApiPropertyOptional({ example: 'Advanced Adult Echocardiography Fellowship' })
  @IsOptional()
  @IsString()
  title_en?: string;

  @ApiProperty({ example: 'دانشگاه علوم پزشکی تهران / مرکز قلب تهران' })
  @IsString()
  @IsNotEmpty()
  issuing_institution: string;

  @ApiProperty({ enum: ['BOARD_CERTIFICATION', 'FELLOWSHIP', 'CERTIFICATE', 'DIPLOMA', 'LICENSE', 'SPECIALIZED_TRAINING'] })
  @IsIn(['BOARD_CERTIFICATION', 'FELLOWSHIP', 'CERTIFICATE', 'DIPLOMA', 'LICENSE', 'SPECIALIZED_TRAINING'])
  credential_type: 'BOARD_CERTIFICATION' | 'FELLOWSHIP' | 'CERTIFICATE' | 'DIPLOMA' | 'LICENSE' | 'SPECIALIZED_TRAINING';

  @ApiPropertyOptional({ example: '2022-06-01' })
  @IsOptional()
  @IsDateString()
  issue_date?: string;

  @ApiPropertyOptional({ example: '2028-06-01' })
  @IsOptional()
  @IsDateString()
  expiry_date?: string;

  @ApiPropertyOptional({ example: 'https://storage.yara.care/quals/echo-cert.pdf' })
  @IsOptional()
  @IsString()
  verification_document_url?: string;
}

export class VerifyProviderQualificationDto {
  @ApiProperty({ enum: ['VERIFIED', 'REJECTED', 'EXPIRED', 'SUSPENDED', 'REVOKED'] })
  @IsIn(['VERIFIED', 'REJECTED', 'EXPIRED', 'SUSPENDED', 'REVOKED'])
  status: 'VERIFIED' | 'REJECTED' | 'EXPIRED' | 'SUSPENDED' | 'REVOKED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  verification_notes?: string;
}

export class AuthorizeProviderScopeDto {
  @ApiProperty({ example: '3fa85f64-5717-4562-b3fc-2c963f66afa6' })
  @IsUUID()
  user_id: string;

  @ApiProperty({ example: '3fa85f64-5717-4562-b3fc-2c963f66afa6' })
  @IsUUID()
  intervention_id: string;

  @ApiProperty({ enum: ['INDEPENDENT', 'UNDER_SUPERVISION', 'DELEGATED', 'RESTRICTED'], default: 'INDEPENDENT' })
  @IsIn(['INDEPENDENT', 'UNDER_SUPERVISION', 'DELEGATED', 'RESTRICTED'])
  authorization_level: 'INDEPENDENT' | 'UNDER_SUPERVISION' | 'DELEGATED' | 'RESTRICTED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supervising_provider_id?: string;

  @ApiProperty({ example: ['CHANNEL-TEXT', 'CHANNEL-VOICE', 'CHANNEL-VIDEO', 'CHANNEL-IN_PERSON'] })
  @IsArray()
  @IsString({ each: true })
  permitted_channels: string[];

  @ApiProperty({ example: ['SETTING-CLINIC', 'SETTING-VIRTUAL'] })
  @IsArray()
  @IsString({ each: true })
  permitted_settings: string[];

  @ApiPropertyOptional({ example: '2024-01-01' })
  @IsOptional()
  @IsDateString()
  valid_from?: string;

  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @IsDateString()
  valid_to?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED'], default: 'ACTIVE' })
  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED'])
  status?: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED';
}
