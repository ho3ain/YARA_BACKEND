import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpsertInterventionDto {
  @ApiProperty({ example: 'INT-WOUND-DEBRIDE' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 50)
  code: string;

  @ApiProperty({ example: 'دبریدمان و پانسمان تخصصی زخم‌های مزمن' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 200)
  name_fa: string;

  @ApiProperty({ example: 'Advanced Chronic & Diabetic Wound Care / Debridement' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 200)
  name_en: string;

  @ApiProperty({ example: 'NURSING' })
  @IsString()
  @IsNotEmpty()
  @Length(2, 100)
  category: string;

  @ApiPropertyOptional({ example: 'پانسمان نوین و مراقبت تخصصی التیام زخم' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'Wound Healing Society Guidelines 2024' })
  @IsOptional()
  @IsString()
  clinical_guideline_ref?: string;

  @ApiProperty({ example: ['PR-NUR', 'PR-MED'] })
  @IsArray()
  @IsString({ each: true })
  authorized_profession_codes: string[];

  @ApiProperty({ example: ['QUAL-WOUND-CARE'] })
  @IsArray()
  @IsString({ each: true })
  required_qualifications: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class LinkServiceInterventionDto {
  @ApiProperty({ example: '3fa85f64-5717-4562-b3fc-2c963f66afa6' })
  @IsUUID()
  service_type_id: string;

  @ApiProperty({ example: '3fa85f64-5717-4562-b3fc-2c963f66afa6' })
  @IsUUID()
  intervention_id: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_mandatory?: boolean;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  execution_order?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpsertServiceDeliveryModeDto {
  @ApiProperty({ example: '3fa85f64-5717-4562-b3fc-2c963f66afa6' })
  @IsUUID()
  service_type_id: string;

  @ApiProperty({
    enum: ['CHANNEL-TEXT', 'CHANNEL-VOICE', 'CHANNEL-VIDEO', 'CHANNEL-IN_PERSON', 'CHANNEL-DEVICE_SYNC'],
    example: 'CHANNEL-VIDEO',
  })
  @IsIn(['CHANNEL-TEXT', 'CHANNEL-VOICE', 'CHANNEL-VIDEO', 'CHANNEL-IN_PERSON', 'CHANNEL-DEVICE_SYNC'])
  interaction_channel: 'CHANNEL-TEXT' | 'CHANNEL-VOICE' | 'CHANNEL-VIDEO' | 'CHANNEL-IN_PERSON' | 'CHANNEL-DEVICE_SYNC';

  @ApiProperty({
    enum: ['SETTING-CLINIC', 'SETTING-HOME', 'SETTING-WORKPLACE', 'SETTING-LAB_CENTER', 'SETTING-VIRTUAL'],
    example: 'SETTING-VIRTUAL',
  })
  @IsIn(['SETTING-CLINIC', 'SETTING-HOME', 'SETTING-WORKPLACE', 'SETTING-LAB_CENTER', 'SETTING-VIRTUAL'])
  care_setting: 'SETTING-CLINIC' | 'SETTING-HOME' | 'SETTING-WORKPLACE' | 'SETTING-LAB_CENTER' | 'SETTING-VIRTUAL';

  @ApiPropertyOptional({
    enum: ['EXEC-DIRECT', 'EXEC-SUPERVISED', 'EXEC-DELEGATED', 'EXEC-COLLABORATIVE', 'EXEC-ALGORITHMIC'],
    default: 'EXEC-DIRECT',
  })
  @IsOptional()
  @IsIn(['EXEC-DIRECT', 'EXEC-SUPERVISED', 'EXEC-DELEGATED', 'EXEC-COLLABORATIVE', 'EXEC-ALGORITHMIC'])
  execution_model?: 'EXEC-DIRECT' | 'EXEC-SUPERVISED' | 'EXEC-DELEGATED' | 'EXEC-COLLABORATIVE' | 'EXEC-ALGORITHMIC';

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  min_notice_minutes?: number;

  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @IsInt()
  @Min(5)
  max_duration_minutes?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  requires_address?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class LinkServiceTopicDto {
  @ApiProperty({ example: '3fa85f64-5717-4562-b3fc-2c963f66afa6' })
  @IsUUID()
  service_type_id: string;

  @ApiProperty({ example: 'H07.01', description: 'Master Taxonomy Topic Code (e.g. H07 for Mental Health, H11 for Diabetes/Endocrine)' })
  @IsString()
  @IsNotEmpty()
  topic_code: string;

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  relevance_weight?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_primary?: boolean;

  @ApiPropertyOptional({ default: false, description: 'True for sensitive topics like psychiatric, addiction, or stigmatized conditions to prevent commercial tracking' })
  @IsOptional()
  @IsBoolean()
  is_commercial_prohibited?: boolean;

  @ApiPropertyOptional({ example: 'درمان افسردگی اساسی مقاوم به درمان' })
  @IsOptional()
  @IsString()
  clinical_indication?: string;
}
