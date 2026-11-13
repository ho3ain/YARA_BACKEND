import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateCaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  serviceTypeKey?: string;

  @IsOptional()
  @IsUUID()
  topicId?: string;

  @IsOptional()
  @IsUUID()
  intentId?: string;

  /** A free-form question is ALWAYS allowed, with or without Topic/Intent. */
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  question!: string;

  @IsOptional()
  @IsObject()
  answers?: Record<string, unknown>;

  @IsOptional()
  @IsIn(['standard', 'priority', 'guaranteed'])
  priority?: string;
}

export class UpdateCaseDto {
  @IsOptional()
  @IsUUID()
  topicId?: string | null;

  @IsOptional()
  @IsUUID()
  intentId?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  question?: string;

  @IsOptional()
  @IsObject()
  answers?: Record<string, unknown>;
}

export class CancelCaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class FeedbackDto {
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class GrantConsentDto {
  @IsString()
  @MaxLength(80)
  purpose!: string;

  @IsArray()
  @IsString({ each: true })
  scopes!: string[];

  /** Lifetime is bounded by the product policy, never by the client alone. */
  @IsInt()
  @Min(1)
  requestedTtlMinutes!: number;
}

export class MessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  content!: string;
}

export class AdditionalInformationDto extends MessageDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requestedFields?: string[];
}

export class AttachmentDto {
  @IsString()
  @MaxLength(100)
  declaredMimeType!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  fileName!: string;

  @IsString()
  @MinLength(1)
  contentBase64!: string;

  @IsOptional()
  @IsUUID('4')
  intakeSessionId?: string;

  @IsOptional()
  @IsUUID('4')
  questionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  documentType?: string;
}

export class PaymentVerifyDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  paymentReference!: string;

  /** Accepted for gateway return URLs; NEVER trusted as a success claim. */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  authority?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  status?: string;

  /** Verified by the server-side gateway adapter; never trusted as success. */
  @IsOptional()
  @IsString()
  @MaxLength(512)
  signature?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  gatewayTimestamp?: string;
}

export class RefundDto {
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  idempotencyKey!: string;
}

export class ReferralDto {
  @IsString()
  @MaxLength(50)
  targetDomain!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;
}

export class RejectCaseDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;
}

export class AdminOverrideDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;

  @IsOptional()
  @IsBoolean()
  notifyOwner?: boolean;
}
