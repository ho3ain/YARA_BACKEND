import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsDateString,
  ArrayUnique,
  IsArray,
  IsDefined,
  IsIn,
  IsInt,
  IsBoolean,
  Matches,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { ClaimDimension } from './provider.entities';

export const CLAIM_DIMENSIONS = [
  'identity',
  'credential',
  'qualification',
  'specialty',
  'subspecialty',
  'declared_area',
  'practice_location',
  'education',
  'experience',
  'language',
  'practice_center',
] as const;
export class DraftClaimDto {
  @ApiProperty({ enum: CLAIM_DIMENSIONS })
  @IsIn(CLAIM_DIMENSIONS)
  dimension: ClaimDimension;
  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  value: string;
  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  catalog_entry_id?: string;
  @ApiProperty({ type: [String], maxItems: 8, uniqueItems: true })
  @IsArray()
  @ArrayMaxSize(8)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  document_ids: string[];
}
export class ProviderDraftDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @MaxLength(100)
  first_name: string;
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @MaxLength(100)
  last_name: string;
  @ApiProperty({ maxLength: 80 })
  @IsString()
  @MaxLength(80)
  license_number: string;
  @ApiProperty({ type: [DraftClaimDto], maxItems: 30 })
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => DraftClaimDto)
  claims: DraftClaimDto[];
}
export class SaveProviderDraftDto {
  @ApiProperty({
    type: Number,
    minimum: 0,
    description:
      'CAS version returned by the preceding server read; stale versions return 409.',
  })
  @IsInt()
  @Min(0)
  expected_version: number;
  @ApiProperty({ type: ProviderDraftDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => ProviderDraftDto)
  draft: ProviderDraftDto;
}
export class ProviderVersionDto {
  @ApiProperty({
    type: Number,
    minimum: 0,
    description:
      'CAS version returned by the preceding server read; stale versions return 409.',
  })
  @IsInt()
  @Min(0)
  expected_version: number;
}
export class ProviderClaimDecisionDto extends ProviderVersionDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') claim_id: string;
  @ApiProperty({ enum: ['verified', 'rejected', 'self_declared'] })
  @IsIn(['verified', 'rejected', 'self_declared'])
  status: 'verified' | 'rejected' | 'self_declared';
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  valid_from?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  expires_at?: string;
}
export class ProviderPolicyRecordDto {
  @ApiProperty({ minLength: 3, maxLength: 500 })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  approval_reference: string;
}
export class ProviderClaimValidityDto extends ProviderVersionDto {
  @ApiProperty({ enum: ['verified', 'suspended', 'revoked'] })
  @IsIn(['verified', 'suspended', 'revoked'])
  status: 'verified' | 'suspended' | 'revoked';
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  valid_from?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  expires_at?: string;
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
  @ApiProperty({ minLength: 3, maxLength: 500 })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  evidence_source: string;
}
export class ProviderReviewDto extends ProviderVersionDto {
  @ApiPropertyOptional({
    type: [ProviderClaimDecisionDto],
    minItems: 1,
    maxItems: 30,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ProviderClaimDecisionDto)
  claim_decisions?: ProviderClaimDecisionDto[];
  @ApiProperty({
    enum: [
      'UNDER_REVIEW',
      'NEEDS_CORRECTION',
      'REJECTED',
      'ESCALATED',
      'APPROVED',
    ],
    description:
      'Final approval requires current per-claim decisions, explicit validity and an authorized reviewer distinct from the applicant.',
  })
  @IsIn([
    'UNDER_REVIEW',
    'NEEDS_CORRECTION',
    'REJECTED',
    'ESCALATED',
    'APPROVED',
  ])
  state: string;
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
  @ApiProperty({ minLength: 3, maxLength: 500 })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  evidence_source: string;
}

export class SaveProviderCatalogDto extends ProviderVersionDto {
  @ApiProperty({
    enum: [
      'specialty',
      'subspecialty',
      'qualification',
      'declared_area',
      'practice_center',
    ],
  })
  @IsIn([
    'specialty',
    'subspecialty',
    'qualification',
    'declared_area',
    'practice_center',
  ])
  kind:
    | 'specialty'
    | 'subspecialty'
    | 'qualification'
    | 'declared_area'
    | 'practice_center';
  @ApiProperty({ maxLength: 80, pattern: '^[a-z][a-z0-9_]*$' })
  @IsString()
  @MaxLength(80)
  @Matches(/^[a-z][a-z0-9_]*$/)
  key: string;
  @ApiProperty({ enum: ['doctor', 'pharmacist'] })
  @IsIn(['doctor', 'pharmacist'])
  provider_type: 'doctor' | 'pharmacist';
  @ApiProperty({ maxLength: 160 })
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  label_fa: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) label_en: string;
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('4')
  parent_id?: string | null;
  @ApiProperty() @IsBoolean() evidence_required: boolean;
  @ApiProperty({
    maxLength: 500,
    description:
      'Actual authoritative reference, or explicit uncertainty while inactive. No official reference is generated.',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  source_reference: string;
  @ApiProperty({
    enum: ['draft', 'inactive', 'active'],
    description:
      'Activation is an attributable admin decision requiring a source; it never publishes claims or grants services.',
  })
  @IsIn(['draft', 'inactive', 'active'])
  status: 'draft' | 'inactive' | 'active';
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}

export class SaveProviderRequirementDto extends ProviderVersionDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') service_type_id: string;
  @ApiProperty({ enum: ['doctor', 'pharmacist'] })
  @IsIn(['doctor', 'pharmacist'])
  provider_type: 'doctor' | 'pharmacist';
  @ApiProperty({ minLength: 3, maxLength: 3000 })
  @IsString()
  @MinLength(3)
  @MaxLength(3000)
  description: string;
  @ApiProperty({ type: [String], maxItems: 30 })
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  required_entry_ids: string[];
  @ApiProperty({ minLength: 1, maxLength: 50 })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  consultation_mode: string;
  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  duration_minutes?: number;
  @ApiProperty({ type: [String], maxItems: 30 })
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  prerequisites: string[];
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  intake_schema_id?: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  safety_reference?: string;
  @ApiProperty({ minLength: 3, maxLength: 500 })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  source_reference: string;
  @ApiProperty({ enum: ['draft', 'inactive', 'active'] })
  @IsIn(['draft', 'inactive', 'active'])
  status: 'draft' | 'inactive' | 'active';
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}
export class SaveProviderAuthorizationDto extends ProviderVersionDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') service_type_id: string;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) requirement_version: number;
  @ApiProperty({ enum: ['authorized', 'suspended', 'revoked'] })
  @IsIn(['authorized', 'suspended', 'revoked'])
  status: 'authorized' | 'suspended' | 'revoked';
  @ApiProperty({ type: [String], maxItems: 30 })
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  claim_ids: string[];
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  expires_at?: string;
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}

export class ProviderActivityDto extends ProviderVersionDto {
  @ApiProperty({ enum: ['active', 'suspended'] })
  @IsIn(['active', 'suspended'])
  status: 'active' | 'suspended';
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}
export const DELEGATABLE_PROVIDER_PERMISSIONS = [
  'provider.review.read',
  'provider.review.work',
  'provider.review.approve',
  'provider.document.read',
  'provider.catalog.manage',
  'provider.authorization.manage',
  'provider.activity.manage',
] as const;
export class SaveDelegatedRoleDto extends ProviderVersionDto {
  @ApiProperty({ minLength: 2, maxLength: 100 })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  title: string;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiProperty({ enum: DELEGATABLE_PROVIDER_PERMISSIONS, isArray: true })
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsIn(DELEGATABLE_PROVIDER_PERMISSIONS, { each: true })
  permissions: string[];
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}
export class AssignDelegatedRoleDto extends ProviderVersionDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') user_id: string;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}

export const SELF_DECLARABLE_CLAIM_DIMENSIONS = [
  'practice_location',
  'declared_area',
  'experience',
  'language',
] as const;
export const VERIFIED_EVIDENCE_CLAIM_DIMENSIONS = [
  'identity',
  'credential',
  'qualification',
  'specialty',
  'subspecialty',
  'education',
  'practice_center',
] as const;

export class ProviderPublicProfileExperienceDto {
  @ApiProperty({ maxLength: 160 })
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  title: string;
  @ApiProperty({ maxLength: 160 })
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  organization: string;
  @ApiProperty({ maxLength: 100 }) @IsString() @MaxLength(100) period: string;
  @ApiProperty({ maxLength: 1000 })
  @IsString()
  @MaxLength(1000)
  description: string;
}
export class SaveProviderPublicProfileDto extends ProviderVersionDto {
  @ApiProperty() @IsBoolean() published: boolean;
  @ApiProperty({ minLength: 0, maxLength: 500 })
  @IsString()
  @MaxLength(500)
  consent_text: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) headline: string;
  @ApiProperty({ maxLength: 2000 }) @IsString() @MaxLength(2000) about: string;
  @ApiProperty({ maxLength: 100 }) @IsString() @MaxLength(100) city: string;
  @ApiProperty({ type: [String], maxItems: 20 })
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  languages: string[];
  @ApiProperty({ type: [ProviderPublicProfileExperienceDto], maxItems: 50 })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProviderPublicProfileExperienceDto)
  experience: ProviderPublicProfileExperienceDto[];
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}
export class ProviderPublicDirectoryQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @Transform(({ value }: { value: unknown }) =>
    value === undefined ? undefined : Number(value),
  )
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @Transform(({ value }: { value: unknown }) =>
    value === undefined ? undefined : Number(value),
  )
  @IsInt()
  @Min(0)
  offset?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;
}
