import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateProviderDto {
  @IsUUID()
  userId!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  maxActiveCases?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  specialties?: string[];

  @IsOptional()
  @IsBoolean()
  freeFormEnabled?: boolean;
}

export class SetProviderStatusDto {
  @IsIn(['pending', 'verified', 'rejected', 'suspended'])
  status!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  /** Explicit operational switch; no implicit activation on verification. */
  @IsOptional()
  @IsBoolean()
  acceptingCases?: boolean;
}

export class CreateCredentialDto {
  @IsString()
  @MaxLength(80)
  credentialType!: string;

  @IsString()
  @MaxLength(100)
  declaredMimeType!: string;

  @IsString()
  @MinLength(1)
  contentBase64!: string;
}

export class SetCapabilityDto {
  @IsOptional()
  @IsUUID()
  topicId?: string | null;

  @IsOptional()
  @IsUUID()
  intentId?: string | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class SetAvailabilityDto {
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @IsInt()
  @Min(0)
  @Max(1439)
  startMinute!: number;

  @IsInt()
  @Min(1)
  @Max(1440)
  endMinute!: number;
}

export class ManualAssignDto {
  @IsUUID()
  providerUserId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;
}
