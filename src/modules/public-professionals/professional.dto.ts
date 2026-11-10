import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
const optional = (_: unknown, value: unknown) => value !== undefined;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
export class ResumeEntryDto {
  @ApiProperty({ maxLength: 160 })
  @Transform(trim)
  @IsString()
  @Length(1, 160)
  title: string;
  @ApiProperty({ maxLength: 160 })
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  organization: string;
  @ApiProperty({ maxLength: 80 })
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  period: string;
  @ApiProperty({ maxLength: 1000 })
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description: string;
}
export class SaveProfessionalDto {
  /** 0 means new; stale edits must never overwrite another tab. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  @IsInt()
  @Min(0)
  revision: number;
  @ApiPropertyOptional({ default: false })
  @ValidateIf(optional)
  @IsBoolean()
  published?: boolean;
  @ApiPropertyOptional({ maxLength: 160 })
  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  headline?: string;
  @ApiPropertyOptional({ maxLength: 3000 })
  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @MaxLength(3000)
  about?: string;
  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  city?: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  practice_address?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 12 })
  @ValidateIf(optional)
  @IsArray()
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  specialties?: string[];
  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @ValidateIf(optional)
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  skills?: string[];
  @ApiPropertyOptional({ type: [String], maxItems: 12 })
  @ValidateIf(optional)
  @IsArray()
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  languages?: string[];
  @ApiPropertyOptional({ type: () => [ResumeEntryDto], maxItems: 15 })
  @ValidateIf(optional)
  @IsArray()
  @ArrayMaxSize(15)
  @ValidateNested({ each: true })
  @Type(() => ResumeEntryDto)
  experience?: ResumeEntryDto[];
  @ApiPropertyOptional({ type: () => [ResumeEntryDto], maxItems: 15 })
  @ValidateIf(optional)
  @IsArray()
  @ArrayMaxSize(15)
  @ValidateNested({ each: true })
  @Type(() => ResumeEntryDto)
  education?: ResumeEntryDto[];
  @ApiPropertyOptional({ type: () => [ResumeEntryDto], maxItems: 15 })
  @ValidateIf(optional)
  @IsArray()
  @ArrayMaxSize(15)
  @ValidateNested({ each: true })
  @Type(() => ResumeEntryDto)
  awards?: ResumeEntryDto[];
}
export class ProfessionalDirectoryQuery {
  @ApiPropertyOptional({ enum: ['doctor', 'pharmacist'] })
  @ValidateIf(optional)
  @IsIn(['doctor', 'pharmacist'])
  role?: 'doctor' | 'pharmacist';
  @ApiPropertyOptional({ maxLength: 80 })
  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  specialty?: string;
  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  city?: string;
  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;
  @ApiPropertyOptional({
    type: 'integer',
    default: 1,
    minimum: 1,
    maximum: 10000,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page: number = 1;
  @ApiPropertyOptional({
    type: 'integer',
    default: 20,
    minimum: 1,
    maximum: 30,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  limit: number = 20;
}
/** Independent from private ORM entities; no contacts or operational metadata. */
export class PublicProfessionalResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ['doctor', 'pharmacist'] }) role: string;
  @ApiProperty() display_name: string;
  @ApiProperty() license_number: string;
  @ApiProperty({ enum: [true] }) identity_verified: boolean;
  @ApiProperty() headline: string;
  @ApiProperty() about: string;
  @ApiProperty() city: string;
  @ApiProperty() practice_address: string;
  @ApiProperty({ type: [String] }) specialties: string[];
  @ApiProperty({ type: [String] }) skills: string[];
  @ApiProperty({ type: [String] }) languages: string[];
  @ApiProperty({ type: () => [ResumeEntryDto] }) experience: ResumeEntryDto[];
  @ApiProperty({ type: () => [ResumeEntryDto] }) education: ResumeEntryDto[];
  @ApiProperty({ type: () => [ResumeEntryDto] }) awards: ResumeEntryDto[];
  @ApiProperty({ type: String, nullable: true }) avatar_url: string | null;
  @ApiProperty({ type: String, nullable: true }) banner_url: string | null;
  @ApiProperty({ enum: ['self_declared'] }) claims_source: string;
  @ApiProperty({
    type: 'object',
    properties: {
      direct_booking_enabled: { type: 'boolean', enum: [false] },
      provider_selection_enabled: { type: 'boolean', enum: [false] },
    },
  })
  consultation: {
    direct_booking_enabled: false;
    provider_selection_enabled: false;
  };
}
export class ProfessionalDirectoryResponseDto {
  @ApiProperty({ type: () => [PublicProfessionalResponseDto] })
  items: PublicProfessionalResponseDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
}
