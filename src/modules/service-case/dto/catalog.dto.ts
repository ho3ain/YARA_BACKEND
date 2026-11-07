import {
  IsDateString,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class UpsertServiceTypeDto {
  @IsString()
  @MaxLength(80)
  key!: string;

  @IsString()
  @MaxLength(200)
  nameFa!: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  domain?: string;

  @IsOptional()
  @IsString()
  formSchemaId?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}

export class UpsertTopicDto {
  @IsString()
  @MaxLength(80)
  key!: string;

  @IsString()
  @MaxLength(200)
  nameFa!: string;

  @IsOptional()
  @IsString()
  parentTopicId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  groupKey?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsString()
  formSchemaId?: string | null;

  @IsOptional()
  @IsBoolean()
  outOfScope?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}

export class UpsertIntentDto {
  @IsString()
  @MaxLength(80)
  key!: string;

  @IsString()
  @MaxLength(200)
  nameFa!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  groupKey?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsString()
  formSchemaId?: string | null;

  @IsOptional()
  @IsBoolean()
  requiresReview?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}

export class CreateFormSchemaDto {
  @IsString()
  @MaxLength(80)
  key!: string;

  @IsObject()
  schema!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}

export class UpsertPricingDto {
  @IsString()
  serviceTypeId!: string;

  @IsInt()
  @Min(1)
  amountMinor!: number;

  @IsString()
  @MinLength(3)
  @MaxLength(8)
  currency!: string;

  @IsInt()
  @Min(0)
  @Max(10000)
  commissionBps!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  providerShareMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  platformShareMinor?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}

export class UpsertSlaDto {
  @IsString()
  serviceTypeId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(24)
  priority?: string;

  @IsInt()
  @Min(1)
  acceptanceDueMinutes!: number;

  @IsInt()
  @Min(1)
  firstResponseDueMinutes!: number;

  @IsInt()
  @Min(1)
  finalAnswerDueMinutes!: number;

  @IsInt()
  @Min(1)
  patientReplyDueMinutes!: number;

  @IsInt()
  @Min(0)
  warningMinutes!: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}

export class UpsertPolicyDto {
  @IsString()
  @MaxLength(80)
  key!: string;

  @IsObject()
  config!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}

export class SetActiveDto {
  @IsBoolean()
  active!: boolean;
}

export class RejectCredentialDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class AdminQueryDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  status?: string[];
}
