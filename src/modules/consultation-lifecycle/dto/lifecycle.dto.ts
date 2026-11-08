import {
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
} from 'class-validator';

import {
  APPEAL_OUTCOMES,
  APPEAL_REASON_CODES,
  END_REASON_CODES,
  PAYMENT_METHODS,
  REPORT_REASON_CODES,
  REPORT_RESOLUTIONS,
  SERVICE_TYPE_KEYS,
} from '../../consultation-commerce/constants';

export class CreatePendingOrderDto {
  @IsUUID()
  caseId!: string;

  @IsIn(PAYMENT_METHODS)
  method!: (typeof PAYMENT_METHODS)[number];

  @IsIn(SERVICE_TYPE_KEYS)
  serviceTypeKey!: (typeof SERVICE_TYPE_KEYS)[number];

  @IsString()
  @MinLength(8)
  idempotencyKey!: string;
}

export class RequestEndDto {
  @IsUUID()
  caseId!: string;

  @IsIn(END_REASON_CODES)
  reasonCode!: (typeof END_REASON_CODES)[number];

  @IsOptional()
  @IsString()
  note?: string;
}

export class RespondEndDto {
  @IsIn(['confirm', 'appeal'])
  response!: 'confirm' | 'appeal';

  @IsOptional()
  @IsIn(APPEAL_REASON_CODES)
  appealReasonCode?: (typeof APPEAL_REASON_CODES)[number];

  @IsOptional()
  @IsString()
  note?: string;
}

export class CreateAppealDto {
  @IsUUID()
  caseId!: string;

  @IsIn(APPEAL_REASON_CODES)
  reasonCode!: (typeof APPEAL_REASON_CODES)[number];

  @IsOptional()
  @IsString()
  freeText?: string;
}

export class CreateSurveyDto {
  @IsUUID()
  caseId!: string;

  @IsInt()
  @Min(1)
  @Max(5)
  overallRating!: number;

  @IsInt()
  @Min(1)
  @Max(5)
  responseSpeedRating!: number;

  @IsInt()
  @Min(1)
  @Max(5)
  behaviorRating!: number;

  @IsInt()
  @Min(1)
  @Max(5)
  usefulnessRating!: number;

  @IsOptional()
  @IsString()
  comment?: string;
}

export class CreateReportDto {
  @IsUUID()
  caseId!: string;

  @IsUUID()
  reportedUserId!: string;

  @IsIn(REPORT_REASON_CODES)
  reasonCode!: (typeof REPORT_REASON_CODES)[number];

  @IsOptional()
  @IsUUID()
  messageId?: string;

  @IsOptional()
  @IsString()
  freeText?: string;
}

export class ReviewAppealDto {
  @IsIn(APPEAL_OUTCOMES)
  outcome!: (typeof APPEAL_OUTCOMES)[number];

  @IsOptional()
  @IsString()
  reviewNotes?: string;
}

export class ResolveReportDto {
  @IsIn(REPORT_RESOLUTIONS)
  resolution!: (typeof REPORT_RESOLUTIONS)[number];

  @IsOptional()
  @IsString()
  note?: string;
}

export class ConfirmSettlementDto {
  @IsUUID()
  runId!: string;

  @IsString()
  @MinLength(3)
  paymentReference!: string;
}


/** Launch-readiness: owner/legal/provider decisions are NEVER inferred here. */
export class CreateNotificationTemplateDto {
  @IsString()
  @MinLength(3)
  eventType!: string;

  @IsString()
  @MinLength(2)
  locale!: string;

  @IsString()
  @MinLength(3)
  subjectFa!: string;

  @IsString()
  @MinLength(3)
  bodyFa!: string;
}

export class ApproveTemplateDto {
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class ApproveCatalogItemDto {
  @IsIn(['topic', 'intent'])
  kind!: 'topic' | 'intent';

  @IsUUID()
  itemId!: string;

  /** Explicit owner decision reference; without it approval is BLOCKED. */
  @IsString()
  @MinLength(3)
  ownerDecisionReference!: string;
}

export class RecordBackupDrillDto {
  @IsString()
  sourceDatabase!: string;

  @IsString()
  targetDatabase!: string;

  @IsString()
  method!: string;

  @IsIn(['pass', 'fail', 'not_performed'])
  result!: 'pass' | 'fail' | 'not_performed';

  @IsOptional()
  @IsNumber()
  rowCountBefore?: number;

  @IsOptional()
  @IsNumber()
  rowCountAfter?: number;

  @IsOptional()
  @IsNumber()
  rpoMinutes?: number;

  @IsOptional()
  @IsNumber()
  rtoMinutes?: number;

  @IsOptional()
  @IsObject()
  evidence?: Record<string, unknown>;
}

export class CreateWalletHoldDto {
  @IsUUID()
  caseId!: string;

  @IsIn(['cash', 'compensatory', 'free_trial', 'pro_quota'])
  method!: string;

  @IsNumber()
  amountMinor!: number;

  @IsString()
  @MinLength(3)
  reasonCode!: string;
}

export class ResolveReportLaunchDto extends ResolveReportDto {
  @IsOptional()
  @IsString()
  patientVisibleReason?: string;

  @IsOptional()
  @IsUUID()
  supportTicketId?: string;

  @IsOptional()
  @IsString()
  expiresAt?: string;
}

export class ReviewAppealLaunchDto extends ReviewAppealDto {
  @IsOptional()
  @IsString()
  patientVisibleReason?: string;

  @IsOptional()
  @IsString()
  criteriaVersion?: string;

  @IsOptional()
  @IsUUID()
  supportTicketId?: string;
}

export class ConfirmSettlementLaunchDto extends ConfirmSettlementDto {
  @IsOptional()
  @IsString()
  paymentDocument?: string;

  @IsOptional()
  @IsString()
  trackingNumber?: string;
}
